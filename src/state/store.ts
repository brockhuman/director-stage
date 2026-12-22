import { create } from 'zustand';
import type {
  ActorItem,
  ActorMotionClip,
  AspectRatioPreset,
  AudioSessionState,
  AudioTrackMeta,
  AutomationGroup,
  AutomationLaneId,
  AutomationMode,
  CameraClip,
  CameraOpticsState,
  CameraRecordState,
  CameraTrack,
  DirectorProjectFile,
  DirectorSceneSnapshot,
  FramingPreset,
  KeyLightState,
  LightItem,
  LightKind,
  MocapSessionState,
  MonitorMode,
  PropItem,
  PropKind,
  RigMode,
  RigState,
  SelectedEntity,
  SensorFormat,
  TimelineState,
  Vec3,
} from '../types/scene';
import { ROOM_SPEC } from '../types/scene';
import {
  applyTouchReleaseBlend,
  createEmptyLanes,
  evaluateStateAtTime,
  recordLaneSample,
  resolveLaneMode,
  smoothLane,
  trimLane,
} from '../engine/automation';
import { getActorEyelineY, solveFramingPreset } from '../engine/optics';
import { CHARACTER_SWATCHES, LIGHT_KIND_LABELS, PROP_LABELS } from '../engine/props';
import { smoothActorMotionClip } from '../engine/actorMotion';
import { clearAllLiveActorPoses, clearLiveActorPose } from '../engine/livePoseRegistry';
import {
  createDefaultCameraTracks,
  splitCameraClipAtTime,
  trimCameraClip as trimCameraClipMath,
} from '../engine/cameraClips';
import { stageAudioEngine } from '../engine/audioEngine';

export const INITIAL_MOCAP_STATE: MocapSessionState = {
  activeActorId: null,
  phase: 'idle',
  countdownRemaining: 0,
  trackingMode: 'none',
  headPrecisionActive: false,
  recordedFramesCount: 0,
  error: null,
};

export const INITIAL_CAM_RECORD_STATE: CameraRecordState = {
  phase: 'idle',
  countdownRemaining: 0,
  targetTrackId: null,
  recordedFramesCount: 0,
};

export const INITIAL_AUDIO_STATE: AudioSessionState = {
  name: null,
  durationSec: 0,
  peaks: [],
  volume: 0.85,
  muted: false,
  missingRelinkName: null,
};

const STORAGE_KEY = 'director-stage:v1';
const MAX_UNDO_STEPS = 50;
const COALESCE_WINDOW_MS = 600;

let idCounter = 100;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter}`;
}

export type ClipboardItem =
  | { kind: 'prop'; item: PropItem; pasteCount: number }
  | { kind: 'actor'; item: ActorItem; pasteCount: number }
  | { kind: 'light'; item: LightItem; pasteCount: number };

export function createStarterSnapshot(): DirectorSceneSnapshot {
  const actorA: ActorItem = {
    id: 'actor_a',
    label: 'Actor A',
    color: CHARACTER_SWATCHES[0],
    position: { x: -2.4, y: 0, z: -2.0 },
    rotationY: Math.PI * 0.42,
    pose: 'standing',
  };
  const actorB: ActorItem = {
    id: 'actor_b',
    label: 'Actor B',
    color: CHARACTER_SWATCHES[1],
    position: { x: 2.2, y: 0, z: -1.6 },
    rotationY: -Math.PI * 0.56,
    pose: 'sitting',
  };

  const props: PropItem[] = [
    {
      id: 'prop_table_1',
      kind: 'table',
      label: 'Table 1',
      seed: 1042,
      position: { x: 0.0, y: 0, z: -1.8 },
      rotationY: 0,
      scale: 1,
    },
    {
      id: 'prop_chair_1',
      kind: 'chair',
      label: 'Chair 1',
      seed: 2019,
      position: { x: 2.35, y: 0, z: -1.6 },
      rotationY: -Math.PI * 0.56,
      scale: 1,
    },
    {
      id: 'prop_plant_1',
      kind: 'potted_plant',
      label: 'Potted Plant 1',
      seed: 7741,
      position: { x: -6.2, y: 0, z: -6.0 },
      rotationY: 0.5,
      scale: 1.15,
    },
  ];

  const lights: LightItem[] = [
    {
      id: 'light_key_1',
      kind: 'key_light',
      label: 'Key Light 1',
      position: { x: 7.5, y: 9.5, z: 6.5 },
      intensity: 2.2,
      temp: 'warm',
      enabled: true,
    },
    {
      id: 'light_lamp_1',
      kind: 'floor_lamp',
      label: 'Floor Lamp 1',
      position: { x: 6.4, y: 5.4, z: -5.2 },
      intensity: 1.6,
      temp: 'warm',
      enabled: true,
    },
  ];

  const optics: CameraOpticsState = {
    sensor: 'full_frame',
    focalLengthMm: 35,
    tStop: 2.0,
    focusDistanceFt: 10.9,
    autoFocusAim: false,
    dofEnabled: true,
    focusPeaking: false,
    aspectRatio: '2.39:1',
    showRuleOfThirds: true,
    showCrosshair: false,
  };

  const rig: RigState = {
    mode: 'tripod',
    position: { x: 0.6, y: 5.2, z: 8.6 },
    aimTarget: { x: -2.4, y: 5.2, z: -2.0 },
    rollDeg: 0,
    lockedActorId: null,
    lockKeepOffset: false,
    lockOffset: { x: 3.0, y: 0, z: 10.6 },
    orbit: {
      radiusFt: 10.5,
      azimuthDeg: 18,
      elevationDeg: 6,
    },
    dolly: {
      points: [
        { x: -7.5, y: 0, z: 7.5 },
        { x: 0.0, y: 0, z: 9.2 },
        { x: 7.5, y: 0, z: 6.8 },
      ],
      closed: false,
      progress: 0.5,
    },
    crane: {
      baseX: 6.5,
      baseZ: 8.0,
      armLengthFt: 9.0,
      swingDeg: -45,
      boomDeg: 22,
    },
    handheld: {
      enabled: false,
      intensity: 0.45,
    },
  };

  const timeline: TimelineState = {
    playing: false,
    loop: true,
    currentTime: 0,
    durationSec: 10,
    fps: 24,
    globalMode: 'read',
    groupModes: {
      rig: 'off',
      aim: 'off',
      lens: 'off',
    },
    lanes: createEmptyLanes(),
  };

  return {
    takeName: 'Studio_Take_01',
    actors: [actorA, actorB],
    props,
    lights,
    houseLightIntensity: 0.85,
    optics,
    rig,
    timeline,
    cameraTracks: createDefaultCameraTracks(),
    cameraClips: [],
    monitorMode: 'live',
    audioMeta: null,
  };
}

type LegacyProjectInput = Partial<DirectorProjectFile> & {
  keyLight?: KeyLightState;
};

export function migrateSnapshot(parsed: LegacyProjectInput): DirectorSceneSnapshot | null {
  if (!parsed || !Array.isArray(parsed.actors) || !parsed.rig || !parsed.optics) return null;
  const starter = createStarterSnapshot();

  const actors: ActorItem[] = parsed.actors.map((a, idx) => ({
    ...a,
    color: a.color || CHARACTER_SWATCHES[idx % CHARACTER_SWATCHES.length],
    handProp: a.handProp ?? 'none',
    motionClip: a.motionClip ?? null,
  }));

  let props: PropItem[] = Array.isArray(parsed.props) ? [...parsed.props] : [...starter.props];
  let lights: LightItem[];

  if (Array.isArray(parsed.lights)) {
    lights = parsed.lights;
  } else {
    lights = [];
    if (parsed.keyLight) {
      lights.push({
        id: 'light_key_1',
        kind: 'key_light',
        label: 'Key Light 1',
        position: { ...parsed.keyLight.position },
        intensity: parsed.keyLight.intensity ?? 2.2,
        temp: 'warm',
        enabled: parsed.keyLight.enabled ?? true,
      });
    }
    const legacyLamps = props.filter((p) => p.kind === 'floor_lamp');
    props = props.filter((p) => p.kind !== 'floor_lamp');
    legacyLamps.forEach((lp, idx) => {
      lights.push({
        id: `light_lamp_migrated_${idx + 1}`,
        kind: 'floor_lamp',
        label: lp.label || `Floor Lamp ${idx + 1}`,
        position: { x: lp.position.x, y: 5.4, z: lp.position.z },
        intensity: 1.6,
        temp: 'warm',
        enabled: true,
      });
    });
    if (lights.length === 0) lights = starter.lights;
  }

  return {
    takeName: parsed.takeName ?? starter.takeName,
    actors,
    props,
    lights,
    houseLightIntensity:
      typeof parsed.houseLightIntensity === 'number'
        ? Math.max(0, Math.min(1.5, parsed.houseLightIntensity))
        : starter.houseLightIntensity,
    optics: { ...starter.optics, ...parsed.optics },
    rig: {
      ...starter.rig,
      ...parsed.rig,
      orbit: { ...starter.rig.orbit, ...parsed.rig.orbit },
      dolly: { ...starter.rig.dolly, ...parsed.rig.dolly },
      crane: { ...starter.rig.crane, ...parsed.rig.crane },
      handheld: { ...starter.rig.handheld, ...parsed.rig.handheld },
    },
    timeline: {
      ...starter.timeline,
      ...parsed.timeline,
      playing: false,
      lanes: { ...createEmptyLanes(), ...(parsed.timeline?.lanes ?? {}) },
    },
    cameraTracks:
      Array.isArray(parsed.cameraTracks) && parsed.cameraTracks.length > 0
        ? parsed.cameraTracks
        : createDefaultCameraTracks(),
    cameraClips: Array.isArray(parsed.cameraClips) ? parsed.cameraClips : [],
    monitorMode: parsed.monitorMode === 'edit' ? 'edit' : 'live',
    audioMeta: parsed.audioMeta ?? null,
  };
}

function loadSavedSnapshot(): DirectorSceneSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LegacyProjectInput;
    return migrateSnapshot(parsed);
  } catch {
    return null;
  }
}

function clampFloor(v: number, halfSpan: number): number {
  return Math.max(-halfSpan + 0.6, Math.min(halfSpan - 0.6, v));
}

function clampLightY(kind: LightKind, y: number): number {
  if (kind === 'floor_lamp') return Math.max(2.6, Math.min(10.5, y));
  if (kind === 'key_light') return Math.max(1.5, Math.min(ROOM_SPEC.heightFt - 0.6, y));
  return Math.max(0.35, Math.min(ROOM_SPEC.heightFt - 0.6, y));
}

function extractSnapshot(s: DirectorSceneSnapshot): DirectorSceneSnapshot {
  return structuredClone({
    takeName: s.takeName,
    actors: s.actors,
    props: s.props,
    lights: s.lights,
    houseLightIntensity: s.houseLightIntensity,
    optics: s.optics,
    rig: s.rig,
    timeline: { ...s.timeline, playing: false },
    cameraTracks: s.cameraTracks ?? createDefaultCameraTracks(),
    cameraClips: s.cameraClips ?? [],
    monitorMode: s.monitorMode ?? 'live',
    audioMeta: s.audioMeta ?? null,
  });
}

function sanitizeSelection(
  sel: SelectedEntity,
  snap: DirectorSceneSnapshot
): SelectedEntity {
  if (!sel) return null;
  if (sel.kind === 'actor' && !snap.actors.some((a) => a.id === sel.id)) return null;
  if (sel.kind === 'prop' && !snap.props.some((p) => p.id === sel.id)) return null;
  if (sel.kind === 'light' && !snap.lights.some((l) => l.id === sel.id)) return null;
  return sel;
}

export interface DirectorStoreState extends DirectorSceneSnapshot {
  cameraTracks: CameraTrack[];
  cameraClips: CameraClip[];
  monitorMode: MonitorMode;
  audioMeta: AudioTrackMeta | null;

  selected: SelectedEntity;
  selectedClipId: string | null;
  clickToFocusMode: boolean;
  activeGestureLanes: Set<AutomationLaneId>;
  lastRecordTime: number | null;
  snapshotRequestId: number;
  mocap: MocapSessionState;
  camRecord: CameraRecordState;
  audio: AudioSessionState;

  // Undo / Redo & Internal Clipboard (non-persisted)
  undoPast: DirectorSceneSnapshot[];
  undoFuture: DirectorSceneSnapshot[];
  undoBatchActive: boolean;
  undoBatchPushed: boolean;
  lastUndoCoalesceKey: string | null;
  lastUndoTimestamp: number;
  clipboard: ClipboardItem | null;

  // Selection & UI toggles
  setSelected: (sel: SelectedEntity) => void;
  setTakeName: (name: string) => void;
  setClickToFocusMode: (enabled: boolean) => void;

  // Webcam Mocap (non-persisted session + undoable actor motion clips)
  setMocapState: (patch: Partial<MocapSessionState>) => void;
  stopMocap: () => void;
  setActorMotionClip: (id: string, clip: ActorMotionClip | null) => void;
  smoothActorMotion: (id: string) => void;
  clearActorMotion: (id: string) => void;

  // Multi-Track Camera NLE & Audio Track
  setMonitorMode: (mode: MonitorMode) => void;
  setSelectedClipId: (id: string | null) => void;
  setCamRecordState: (patch: Partial<CameraRecordState>) => void;
  addCameraTrack: () => string;
  toggleCameraTrackMute: (trackId: string) => void;
  findNextRecordTrackId: () => string;
  addCameraClip: (clip: CameraClip) => void;
  moveCameraClip: (clipId: string, startSec: number, trackId: string) => void;
  trimCameraClip: (clipId: string, startSec: number, endSec: number) => void;
  splitSelectedClipAtPlayhead: () => boolean;
  deleteCameraClip: (clipId: string) => void;
  setAudioLoaded: (name: string, durationSec: number, peaks: number[]) => void;
  clearAudioTrack: () => void;
  setAudioVolume: (volume: number) => void;
  toggleAudioMute: () => void;

  // History & Clipboard
  beginUndoBatch: () => void;
  endUndoBatch: () => void;
  undo: () => void;
  redo: () => void;
  copySelected: () => void;
  pasteClipboard: () => void;

  // Stage entities
  spawnActor: () => void;
  spawnProp: (kind: PropKind) => void;
  spawnLight: (kind: LightKind) => void;
  updateActor: (id: string, patch: Partial<ActorItem>) => void;
  toggleActorPose: (id: string) => void;
  deleteActor: (id: string) => void;
  lockCameraToActor: (id: string) => void;
  updateProp: (id: string, patch: Partial<PropItem>) => void;
  deleteProp: (id: string) => void;
  updateLight: (id: string, patch: Partial<LightItem>) => void;
  deleteLight: (id: string) => void;
  setHouseLightIntensity: (intensity: number) => void;
  duplicateSelected: () => void;
  deleteSelected: () => void;

  // Camera Rig & Presets
  setRigMode: (mode: RigMode) => void;
  updateRigPosition: (pos: Vec3) => void;
  updateAimTarget: (target: Vec3) => void;
  setRollDeg: (deg: number) => void;
  setDollyProgress: (u: number) => void;
  addDollyPoint: () => void;
  updateDollyPoint: (index: number, pos: Vec3) => void;
  removeDollyPoint: (index: number) => void;
  toggleDollyClosed: () => void;
  updateOrbit: (patch: Partial<RigState['orbit']>) => void;
  updateCrane: (patch: Partial<RigState['crane']>) => void;
  updateHandheld: (patch: Partial<RigState['handheld']>) => void;
  applyFramingPreset: (preset: FramingPreset) => void;
  toggleSubjectLock: () => void;

  // Optics
  setSensor: (sensor: SensorFormat) => void;
  setFocalLengthMm: (mm: number) => void;
  setTStop: (tStop: number) => void;
  setFocusDistanceFt: (ft: number) => void;
  setAspectRatio: (ar: AspectRatioPreset) => void;
  updateOptics: (patch: Partial<CameraOpticsState>) => void;

  // DAW Timeline & Automation
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  toggleLoop: () => void;
  seek: (t: number) => void;
  setDuration: (sec: number) => void;
  setFps: (fps: 24 | 30) => void;
  setGlobalAutoMode: (mode: AutomationMode) => void;
  setGroupAutoMode: (group: AutomationGroup, mode: AutomationMode) => void;
  beginGesture: (lanes: AutomationLaneId[]) => void;
  endGesture: (lanes: AutomationLaneId[]) => void;
  advanceTimeline: (dtSec: number) => void;
  smoothAutomationLane: (id: AutomationLaneId) => void;
  trimAutomationLane: (id: AutomationLaneId, startSec: number, endSec: number) => void;
  clearAutomationLane: (id: AutomationLaneId) => void;
  clearAllAutomation: () => void;

  // Project IO
  getSnapshot: () => DirectorSceneSnapshot;
  exportProjectJson: () => string;
  importProjectJson: (raw: string) => boolean;
  resetStudio: () => void;
}

function buildUndoPatch(
  s: DirectorStoreState,
  coalesceKey?: string
): Partial<DirectorStoreState> {
  const now = Date.now();
  if (coalesceKey) {
    if (s.undoBatchActive && s.undoBatchPushed) {
      return { lastUndoTimestamp: now };
    }
    if (
      !s.undoBatchActive &&
      s.lastUndoCoalesceKey === coalesceKey &&
      now - s.lastUndoTimestamp < COALESCE_WINDOW_MS
    ) {
      return { lastUndoTimestamp: now };
    }
  }

  const snap = extractSnapshot(s);
  const nextPast =
    s.undoPast.length >= MAX_UNDO_STEPS
      ? [...s.undoPast.slice(s.undoPast.length - MAX_UNDO_STEPS + 1), snap]
      : [...s.undoPast, snap];

  return {
    undoPast: nextPast,
    undoFuture: [],
    undoBatchPushed: s.undoBatchActive ? true : s.undoBatchPushed,
    lastUndoCoalesceKey: coalesceKey ?? null,
    lastUndoTimestamp: now,
  };
}

function readLiveLaneValue(state: DirectorStoreState, id: AutomationLaneId): number {
  switch (id) {
    case 'rig.posX':
      return state.rig.position.x;
    case 'rig.posZ':
      return state.rig.position.z;
    case 'rig.height':
      return state.rig.position.y;
    case 'rig.dollyU':
      return state.rig.dolly.progress;
    case 'rig.orbitAzimuth':
      return state.rig.orbit.azimuthDeg;
    case 'rig.craneSwing':
      return state.rig.crane.swingDeg;
    case 'rig.craneBoom':
      return state.rig.crane.boomDeg;
    case 'rig.roll':
      return state.rig.rollDeg;
    case 'aim.x':
      return state.rig.aimTarget.x;
    case 'aim.y':
      return state.rig.aimTarget.y;
    case 'aim.z':
      return state.rig.aimTarget.z;
    case 'lens.focalLengthMm':
      return state.optics.focalLengthMm;
    case 'lens.focusDistanceFt':
      return state.optics.focusDistanceFt;
    case 'lens.tStop':
      return state.optics.tStop;
  }
}

const initial = loadSavedSnapshot() ?? createStarterSnapshot();

export const useDirectorStore = create<DirectorStoreState>((set, get) => ({
  ...initial,
  cameraTracks: initial.cameraTracks ?? createDefaultCameraTracks(),
  cameraClips: initial.cameraClips ?? [],
  monitorMode: initial.monitorMode ?? 'live',
  audioMeta: initial.audioMeta ?? null,
  selected: null,
  selectedClipId: null,
  clickToFocusMode: false,
  activeGestureLanes: new Set<AutomationLaneId>(),
  lastRecordTime: null,
  snapshotRequestId: 0,
  mocap: { ...INITIAL_MOCAP_STATE },
  camRecord: { ...INITIAL_CAM_RECORD_STATE },
  audio: {
    ...INITIAL_AUDIO_STATE,
    missingRelinkName: initial.audioMeta?.name ?? null,
  },

  undoPast: [],
  undoFuture: [],
  undoBatchActive: false,
  undoBatchPushed: false,
  lastUndoCoalesceKey: null,
  lastUndoTimestamp: 0,
  clipboard: null,

  setSelected: (selected) => set({ selected }),
  setTakeName: (takeName) => set({ takeName }),
  setClickToFocusMode: (clickToFocusMode) => set({ clickToFocusMode }),

  setMocapState: (patch) =>
    set((s) => ({
      mocap: { ...s.mocap, ...patch },
    })),

  stopMocap: () =>
    set((s) => {
      if (s.mocap.activeActorId) {
        clearLiveActorPose(s.mocap.activeActorId);
      } else {
        clearAllLiveActorPoses();
      }
      return { mocap: { ...INITIAL_MOCAP_STATE } };
    }),

  setActorMotionClip: (id, clip) =>
    set((s) => ({
      ...buildUndoPatch(s),
      actors: s.actors.map((a) => (a.id === id ? { ...a, motionClip: clip } : a)),
    })),

  smoothActorMotion: (id) =>
    set((s) => {
      const target = s.actors.find((a) => a.id === id);
      if (!target?.motionClip || target.motionClip.frames.length <= 2) return s;
      return {
        ...buildUndoPatch(s),
        actors: s.actors.map((a) =>
          a.id === id && a.motionClip
            ? { ...a, motionClip: smoothActorMotionClip(a.motionClip, 2) }
            : a
        ),
      };
    }),

  clearActorMotion: (id) =>
    set((s) => ({
      ...buildUndoPatch(s),
      actors: s.actors.map((a) => (a.id === id ? { ...a, motionClip: null } : a)),
    })),

  setMonitorMode: (monitorMode) => set({ monitorMode }),
  setSelectedClipId: (selectedClipId) => set({ selectedClipId }),
  setCamRecordState: (patch) =>
    set((s) => ({
      camRecord: { ...s.camRecord, ...patch },
    })),

  addCameraTrack: () => {
    const cur = get().cameraTracks;
    const nextNum = cur.length + 1;
    const id = `v${nextNum}_${Date.now().toString(36)}`;
    set((s) => ({
      ...buildUndoPatch(s),
      cameraTracks: [...s.cameraTracks, { id, name: `V${nextNum}`, muted: false }],
    }));
    return id;
  },

  toggleCameraTrackMute: (trackId) =>
    set((s) => ({
      ...buildUndoPatch(s),
      cameraTracks: s.cameraTracks.map((tr) =>
        tr.id === trackId ? { ...tr, muted: !tr.muted } : tr
      ),
    })),

  findNextRecordTrackId: () => {
    const s = get();
    // Pick the lowest V-track that has no clip starting near 00:00 (or empty track), else create a new V-track
    for (const tr of s.cameraTracks) {
      const hasClip = s.cameraClips.some((c) => c.trackId === tr.id);
      if (!hasClip) return tr.id;
    }
    return get().addCameraTrack();
  },

  addCameraClip: (clip) =>
    set((s) => {
      let tracks = s.cameraTracks;
      if (!tracks.some((t) => t.id === clip.trackId)) {
        const nextNum = tracks.length + 1;
        tracks = [...tracks, { id: clip.trackId, name: `V${nextNum}`, muted: false }];
      }
      return {
        ...buildUndoPatch(s),
        cameraTracks: tracks,
        cameraClips: [...s.cameraClips, clip],
        selectedClipId: clip.id,
        monitorMode: 'edit',
      };
    }),

  moveCameraClip: (clipId, startSec, trackId) =>
    set((s) => {
      const target = s.cameraClips.find((c) => c.id === clipId);
      if (!target) return s;
      const len = target.endSec - target.startSec;
      const maxStart = Math.max(0, s.timeline.durationSec - len);
      const clampedStart = Math.max(0, Math.min(maxStart, startSec));
      const roundedStart = Math.round(clampedStart * 1000) / 1000;
      const roundedEnd = Math.round((roundedStart + len) * 1000) / 1000;
      return {
        ...buildUndoPatch(s, `nle:move:${clipId}`),
        cameraClips: s.cameraClips.map((c) =>
          c.id === clipId
            ? { ...c, startSec: roundedStart, endSec: roundedEnd, trackId }
            : c
        ),
      };
    }),

  trimCameraClip: (clipId, startSec, endSec) =>
    set((s) => ({
      ...buildUndoPatch(s, `nle:trim:${clipId}`),
      cameraClips: s.cameraClips.map((c) =>
        c.id === clipId
          ? trimCameraClipMath(c, startSec, endSec, s.timeline.durationSec)
          : c
      ),
    })),

  splitSelectedClipAtPlayhead: () => {
    const s = get();
    const t = s.timeline.currentTime;
    // Prefer explicitly selected clip; otherwise find topmost unmuted clip under playhead
    let target = s.selectedClipId
      ? s.cameraClips.find((c) => c.id === s.selectedClipId) ?? null
      : null;
    if (!target || t <= target.startSec + 0.15 || t >= target.endSec - 0.15) {
      for (let i = s.cameraTracks.length - 1; i >= 0; i--) {
        const tr = s.cameraTracks[i];
        if (tr.muted) continue;
        const hit = s.cameraClips.find(
          (c) => c.trackId === tr.id && t > c.startSec + 0.15 && t < c.endSec - 0.15
        );
        if (hit) {
          target = hit;
          break;
        }
      }
    }
    if (!target) return false;
    const rightId = nextId('camclip');
    const split = splitCameraClipAtTime(target, t, rightId);
    if (!split) return false;
    const [left, right] = split;
    set((cur) => ({
      ...buildUndoPatch(cur),
      cameraClips: cur.cameraClips.flatMap((c) => (c.id === target!.id ? [left, right] : [c])),
      selectedClipId: right.id,
    }));
    return true;
  },

  deleteCameraClip: (clipId) =>
    set((s) => ({
      ...buildUndoPatch(s),
      cameraClips: s.cameraClips.filter((c) => c.id !== clipId),
      selectedClipId: s.selectedClipId === clipId ? null : s.selectedClipId,
    })),

  setAudioLoaded: (name, durationSec, peaks) =>
    set((s) => {
      const clampedDur = Math.max(1, Number(durationSec.toFixed(2)));
      return {
        audio: {
          ...s.audio,
          name,
          durationSec: clampedDur,
          peaks,
          missingRelinkName: null,
        },
        audioMeta: { name, durationSec: clampedDur },
        timeline: {
          ...s.timeline,
          durationSec: clampedDur,
          currentTime: 0,
          playing: false,
        },
      };
    }),

  clearAudioTrack: () => {
    stageAudioEngine.clear();
    set((s) => ({
      audio: { ...INITIAL_AUDIO_STATE, volume: s.audio.volume, muted: s.audio.muted },
      audioMeta: null,
      timeline: {
        ...s.timeline,
        durationSec: [5, 10, 20, 30].includes(s.timeline.durationSec)
          ? s.timeline.durationSec
          : 10,
        currentTime: Math.min(s.timeline.currentTime, 10),
        playing: false,
      },
    }));
  },

  setAudioVolume: (volume) => {
    const clamped = Math.max(0, Math.min(1, volume));
    stageAudioEngine.setVolume(clamped);
    set((s) => ({ audio: { ...s.audio, volume: clamped } }));
  },

  toggleAudioMute: () =>
    set((s) => {
      const nextMuted = !s.audio.muted;
      stageAudioEngine.setMuted(nextMuted);
      return { audio: { ...s.audio, muted: nextMuted } };
    }),

  beginUndoBatch: () =>
    set({
      undoBatchActive: true,
      undoBatchPushed: false,
      lastUndoCoalesceKey: null,
    }),

  endUndoBatch: () =>
    set({
      undoBatchActive: false,
      undoBatchPushed: false,
      lastUndoCoalesceKey: null,
    }),

  undo: () =>
    set((s) => {
      if (s.undoPast.length === 0) return s;
      const previous = s.undoPast[s.undoPast.length - 1];
      const current = extractSnapshot(s);
      const restored = structuredClone(previous);
      return {
        ...restored,
        selected: sanitizeSelection(s.selected, restored),
        undoPast: s.undoPast.slice(0, -1),
        undoFuture: [...s.undoFuture.slice(-(MAX_UNDO_STEPS - 1)), current],
        undoBatchActive: false,
        undoBatchPushed: false,
        lastUndoCoalesceKey: null,
      };
    }),

  redo: () =>
    set((s) => {
      if (s.undoFuture.length === 0) return s;
      const next = s.undoFuture[s.undoFuture.length - 1];
      const current = extractSnapshot(s);
      const restored = structuredClone(next);
      return {
        ...restored,
        selected: sanitizeSelection(s.selected, restored),
        undoPast: [...s.undoPast.slice(-(MAX_UNDO_STEPS - 1)), current],
        undoFuture: s.undoFuture.slice(0, -1),
        undoBatchActive: false,
        undoBatchPushed: false,
        lastUndoCoalesceKey: null,
      };
    }),

  copySelected: () =>
    set((s) => {
      const sel = s.selected;
      if (!sel) return s;
      if (sel.kind === 'prop') {
        const orig = s.props.find((p) => p.id === sel.id);
        if (!orig) return s;
        return { clipboard: { kind: 'prop', item: structuredClone(orig), pasteCount: 0 } };
      }
      if (sel.kind === 'actor') {
        const orig = s.actors.find((a) => a.id === sel.id);
        if (!orig) return s;
        return { clipboard: { kind: 'actor', item: structuredClone(orig), pasteCount: 0 } };
      }
      if (sel.kind === 'light') {
        const orig = s.lights.find((l) => l.id === sel.id);
        if (!orig) return s;
        return { clipboard: { kind: 'light', item: structuredClone(orig), pasteCount: 0 } };
      }
      return s;
    }),

  pasteClipboard: () =>
    set((s) => {
      const clip = s.clipboard;
      if (!clip) return s;
      const n = clip.pasteCount + 1;
      const undoPatch = buildUndoPatch(s);

      if (clip.kind === 'prop') {
        const orig = clip.item;
        // Offset cleanly along the prop's local right axis so wall-aligned shelves line up side-by-side
        const step = 1.8 * n;
        const rightX = Math.cos(orig.rotationY);
        const rightZ = -Math.sin(orig.rotationY);
        const count = s.props.filter((p) => p.kind === orig.kind).length + 1;
        const copy: PropItem = {
          ...structuredClone(orig),
          id: nextId('prop'),
          label: `${PROP_LABELS[orig.kind]} ${count}`,
          position: {
            x: clampFloor(orig.position.x + rightX * step, ROOM_SPEC.widthFt / 2),
            y: orig.position.y,
            z: clampFloor(orig.position.z + rightZ * step, ROOM_SPEC.depthFt / 2),
          },
        };
        return {
          ...undoPatch,
          props: [...s.props, copy],
          selected: { kind: 'prop', id: copy.id },
          clipboard: { ...clip, pasteCount: n },
        };
      }

      if (clip.kind === 'actor') {
        const orig = clip.item;
        const step = 1.6 * n;
        const copy: ActorItem = {
          ...structuredClone(orig),
          id: nextId('actor'),
          label: `${orig.label} ${n + 1}`,
          position: {
            x: clampFloor(orig.position.x + step, ROOM_SPEC.widthFt / 2),
            y: 0,
            z: clampFloor(orig.position.z + 0.6 * n, ROOM_SPEC.depthFt / 2),
          },
        };
        return {
          ...undoPatch,
          actors: [...s.actors, copy],
          selected: { kind: 'actor', id: copy.id },
          clipboard: { ...clip, pasteCount: n },
        };
      }

      // Light paste
      const orig = clip.item;
      const count = s.lights.filter((l) => l.kind === orig.kind).length + 1;
      const copy: LightItem = {
        ...structuredClone(orig),
        id: nextId('light'),
        label: `${LIGHT_KIND_LABELS[orig.kind]} ${count}`,
        position: {
          x: clampFloor(orig.position.x + 1.8 * n, ROOM_SPEC.widthFt / 2),
          y: orig.position.y,
          z: clampFloor(orig.position.z + 0.8 * n, ROOM_SPEC.depthFt / 2),
        },
      };
      return {
        ...undoPatch,
        lights: [...s.lights, copy],
        selected: { kind: 'light', id: copy.id },
        clipboard: { ...clip, pasteCount: n },
      };
    }),

  spawnActor: () =>
    set((s) => {
      const undoPatch = buildUndoPatch(s);
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const suffix =
        alphabet[s.actors.length % alphabet.length] +
        (s.actors.length >= 26 ? `${s.actors.length}` : '');
      const offset = (s.actors.length % 5) * 1.6 - 3.2;
      const actor: ActorItem = {
        id: nextId('actor'),
        label: `Actor ${suffix}`,
        color: CHARACTER_SWATCHES[s.actors.length % CHARACTER_SWATCHES.length],
        position: {
          x: clampFloor(offset, ROOM_SPEC.widthFt / 2),
          y: 0,
          z: clampFloor(1.5, ROOM_SPEC.depthFt / 2),
        },
        rotationY: 0,
        pose: 'standing',
      };
      return {
        ...undoPatch,
        actors: [...s.actors, actor],
        selected: { kind: 'actor', id: actor.id },
      };
    }),

  spawnProp: (kind) =>
    set((s) => {
      const undoPatch = buildUndoPatch(s);
      const count = s.props.filter((p) => p.kind === kind).length + 1;
      const seed = Math.floor(Math.random() * 1_000_000) + 1;
      const angle = (s.props.length * 1.1) % (Math.PI * 2);
      const radius = 2.5 + (s.props.length % 4) * 1.5;
      const prop: PropItem = {
        id: nextId('prop'),
        kind,
        label: `${PROP_LABELS[kind]} ${count}`,
        seed,
        position: {
          x: clampFloor(Math.cos(angle) * radius, ROOM_SPEC.widthFt / 2),
          y: 0,
          z: clampFloor(Math.sin(angle) * radius, ROOM_SPEC.depthFt / 2),
        },
        rotationY: 0,
        scale: 1,
      };
      return {
        ...undoPatch,
        props: [...s.props, prop],
        selected: { kind: 'prop', id: prop.id },
      };
    }),

  spawnLight: (kind) =>
    set((s) => {
      const undoPatch = buildUndoPatch(s);
      const count = s.lights.filter((l) => l.kind === kind).length + 1;
      const angle = (s.lights.length * 1.35 + 0.6) % (Math.PI * 2);
      const radius = kind === 'key_light' ? 7.5 : kind === 'floor_lamp' ? 5.2 : 2.6;
      const defaultY = kind === 'key_light' ? 8.5 : kind === 'floor_lamp' ? 5.4 : 3.0;
      const light: LightItem = {
        id: nextId('light'),
        kind,
        label: `${LIGHT_KIND_LABELS[kind]} ${count}`,
        position: {
          x: clampFloor(Math.cos(angle) * radius, ROOM_SPEC.widthFt / 2),
          y: defaultY,
          z: clampFloor(Math.sin(angle) * radius, ROOM_SPEC.depthFt / 2),
        },
        intensity: kind === 'key_light' ? 2.2 : 1.5,
        temp: 'warm',
        enabled: true,
      };
      return {
        ...undoPatch,
        lights: [...s.lights, light],
        selected: { kind: 'light', id: light.id },
      };
    }),

  updateActor: (id, patch) =>
    set((s) => {
      const undoPatch = buildUndoPatch(s, `actor:${id}`);
      const actors = s.actors.map((a) =>
        a.id === id
          ? {
              ...a,
              ...patch,
              position: patch.position
                ? {
                    x: clampFloor(patch.position.x, ROOM_SPEC.widthFt / 2),
                    y: 0,
                    z: clampFloor(patch.position.z, ROOM_SPEC.depthFt / 2),
                  }
                : a.position,
            }
          : a
      );
      let rig = s.rig;
      if (s.rig.lockedActorId === id) {
        const updated = actors.find((a) => a.id === id);
        if (updated) {
          const eyeY = getActorEyelineY(updated);
          rig = {
            ...rig,
            aimTarget: { x: updated.position.x, y: eyeY - 0.1, z: updated.position.z },
          };
        }
      }
      return { ...undoPatch, actors, rig };
    }),

  toggleActorPose: (id) =>
    set((s) => {
      const undoPatch = buildUndoPatch(s);
      const actors = s.actors.map((a) =>
        a.id === id
          ? { ...a, pose: a.pose === 'standing' ? ('sitting' as const) : ('standing' as const) }
          : a
      );
      let rig = s.rig;
      if (s.rig.lockedActorId === id) {
        const updated = actors.find((a) => a.id === id);
        if (updated) {
          rig = {
            ...rig,
            aimTarget: { x: updated.position.x, y: getActorEyelineY(updated) - 0.1, z: updated.position.z },
          };
        }
      }
      return { ...undoPatch, actors, rig };
    }),

  deleteActor: (id) =>
    set((s) => {
      const clearingMocap = s.mocap.activeActorId === id;
      if (clearingMocap) clearLiveActorPose(id);
      return {
        ...buildUndoPatch(s),
        actors: s.actors.filter((a) => a.id !== id),
        rig: s.rig.lockedActorId === id ? { ...s.rig, lockedActorId: null } : s.rig,
        selected: s.selected?.kind === 'actor' && s.selected.id === id ? null : s.selected,
        mocap: clearingMocap ? { ...INITIAL_MOCAP_STATE } : s.mocap,
      };
    }),

  lockCameraToActor: (id) =>
    set((s) => {
      const undoPatch = buildUndoPatch(s);
      if (s.rig.lockedActorId === id) {
        return { ...undoPatch, rig: { ...s.rig, lockedActorId: null } };
      }
      const targetActor = s.actors.find((a) => a.id === id);
      if (!targetActor) return s;
      return {
        ...undoPatch,
        selected: { kind: 'actor', id },
        rig: {
          ...s.rig,
          lockedActorId: id,
          aimTarget: {
            x: targetActor.position.x,
            y: getActorEyelineY(targetActor) - 0.1,
            z: targetActor.position.z,
          },
        },
      };
    }),

  updateProp: (id, patch) =>
    set((s) => ({
      ...buildUndoPatch(s, `prop:${id}`),
      props: s.props.map((p) =>
        p.id === id
          ? {
              ...p,
              ...patch,
              position: patch.position
                ? {
                    x: clampFloor(patch.position.x, ROOM_SPEC.widthFt / 2),
                    y: Math.max(0, patch.position.y),
                    z: clampFloor(patch.position.z, ROOM_SPEC.depthFt / 2),
                  }
                : p.position,
            }
          : p
      ),
    })),

  deleteProp: (id) =>
    set((s) => ({
      ...buildUndoPatch(s),
      props: s.props.filter((p) => p.id !== id),
      selected: s.selected?.kind === 'prop' && s.selected.id === id ? null : s.selected,
    })),

  updateLight: (id, patch) =>
    set((s) => ({
      ...buildUndoPatch(s, `light:${id}`),
      lights: s.lights.map((l) =>
        l.id === id
          ? {
              ...l,
              ...patch,
              position: patch.position
                ? {
                    x: clampFloor(patch.position.x, ROOM_SPEC.widthFt / 2),
                    y: clampLightY(l.kind, patch.position.y),
                    z: clampFloor(patch.position.z, ROOM_SPEC.depthFt / 2),
                  }
                : l.position,
            }
          : l
      ),
    })),

  deleteLight: (id) =>
    set((s) => ({
      ...buildUndoPatch(s),
      lights: s.lights.filter((l) => l.id !== id),
      selected: s.selected?.kind === 'light' && s.selected.id === id ? null : s.selected,
    })),

  setHouseLightIntensity: (intensity) =>
    set((s) => ({
      ...buildUndoPatch(s, 'houseLight'),
      houseLightIntensity: Math.max(0, Math.min(1.5, intensity)),
    })),

  duplicateSelected: () =>
    set((s) => {
      const sel = s.selected;
      if (!sel) return s;
      const undoPatch = buildUndoPatch(s);
      if (sel.kind === 'prop') {
        const orig = s.props.find((p) => p.id === sel.id);
        if (!orig) return s;
        const copy: PropItem = {
          ...orig,
          id: nextId('prop'),
          label: `${PROP_LABELS[orig.kind]} ${s.props.filter((p) => p.kind === orig.kind).length + 1}`,
          seed: orig.seed,
          position: {
            x: clampFloor(orig.position.x + 1.5, ROOM_SPEC.widthFt / 2),
            y: orig.position.y,
            z: clampFloor(orig.position.z + 1.5, ROOM_SPEC.depthFt / 2),
          },
        };
        return { ...undoPatch, props: [...s.props, copy], selected: { kind: 'prop', id: copy.id } };
      }
      if (sel.kind === 'actor') {
        const orig = s.actors.find((a) => a.id === sel.id);
        if (!orig) return s;
        const copy: ActorItem = {
          ...orig,
          id: nextId('actor'),
          label: `${orig.label} 2`,
          color: CHARACTER_SWATCHES[s.actors.length % CHARACTER_SWATCHES.length],
          position: {
            x: clampFloor(orig.position.x + 2.0, ROOM_SPEC.widthFt / 2),
            y: 0,
            z: clampFloor(orig.position.z + 1.0, ROOM_SPEC.depthFt / 2),
          },
        };
        return { ...undoPatch, actors: [...s.actors, copy], selected: { kind: 'actor', id: copy.id } };
      }
      if (sel.kind === 'light') {
        const orig = s.lights.find((l) => l.id === sel.id);
        if (!orig) return s;
        const count = s.lights.filter((l) => l.kind === orig.kind).length + 1;
        const copy: LightItem = {
          ...orig,
          id: nextId('light'),
          label: `${LIGHT_KIND_LABELS[orig.kind]} ${count}`,
          position: {
            x: clampFloor(orig.position.x + 2.0, ROOM_SPEC.widthFt / 2),
            y: orig.position.y,
            z: clampFloor(orig.position.z + 1.5, ROOM_SPEC.depthFt / 2),
          },
        };
        return { ...undoPatch, lights: [...s.lights, copy], selected: { kind: 'light', id: copy.id } };
      }
      return s;
    }),

  deleteSelected: () =>
    set((s) => {
      const sel = s.selected;
      if (!sel) return s;
      const undoPatch = buildUndoPatch(s);
      if (sel.kind === 'prop') {
        return {
          ...undoPatch,
          props: s.props.filter((p) => p.id !== sel.id),
          selected: null,
        };
      }
      if (sel.kind === 'actor') {
        const lockedActorId = s.rig.lockedActorId === sel.id ? null : s.rig.lockedActorId;
        const clearingMocap = s.mocap.activeActorId === sel.id;
        if (clearingMocap) clearLiveActorPose(sel.id);
        return {
          ...undoPatch,
          actors: s.actors.filter((a) => a.id !== sel.id),
          rig: { ...s.rig, lockedActorId },
          selected: null,
          mocap: clearingMocap ? { ...INITIAL_MOCAP_STATE } : s.mocap,
        };
      }
      if (sel.kind === 'light') {
        return {
          ...undoPatch,
          lights: s.lights.filter((l) => l.id !== sel.id),
          selected: null,
        };
      }
      if (sel.kind === 'dollyPin' && s.rig.dolly.points.length > 2) {
        const idx = sel.index;
        return {
          ...undoPatch,
          rig: {
            ...s.rig,
            dolly: {
              ...s.rig.dolly,
              points: s.rig.dolly.points.filter((_, i) => i !== idx),
            },
          },
          selected: null,
        };
      }
      return s;
    }),

  setRigMode: (mode) => set((s) => ({ ...buildUndoPatch(s), rig: { ...s.rig, mode } })),

  updateRigPosition: (pos) =>
    set((s) => ({
      ...buildUndoPatch(s, 'rig:pos'),
      rig: {
        ...s.rig,
        position: {
          x: clampFloor(pos.x, ROOM_SPEC.widthFt / 2),
          y: Math.max(0.8, Math.min(ROOM_SPEC.heightFt - 0.6, pos.y)),
          z: clampFloor(pos.z, ROOM_SPEC.depthFt / 2),
        },
      },
    })),

  updateAimTarget: (target) =>
    set((s) => ({
      ...buildUndoPatch(s, 'rig:aim'),
      rig: {
        ...s.rig,
        aimTarget: {
          x: clampFloor(target.x, ROOM_SPEC.widthFt / 2),
          y: Math.max(0.2, Math.min(ROOM_SPEC.heightFt - 0.5, target.y)),
          z: clampFloor(target.z, ROOM_SPEC.depthFt / 2),
        },
      },
    })),

  setRollDeg: (rollDeg) =>
    set((s) => ({
      ...buildUndoPatch(s, 'rig:roll'),
      rig: { ...s.rig, rollDeg: Math.max(-45, Math.min(45, rollDeg)) },
    })),

  setDollyProgress: (u) =>
    set((s) => ({
      ...buildUndoPatch(s, 'rig:dolly'),
      rig: {
        ...s.rig,
        dolly: { ...s.rig.dolly, progress: Math.max(0, Math.min(1, u)) },
      },
    })),

  addDollyPoint: () =>
    set((s) => {
      const pts = s.rig.dolly.points;
      const last = pts[pts.length - 1] ?? { x: 0, y: 0, z: 6 };
      const nextPt: Vec3 = {
        x: clampFloor(last.x + 3.0, ROOM_SPEC.widthFt / 2),
        y: 0,
        z: clampFloor(last.z - 2.0, ROOM_SPEC.depthFt / 2),
      };
      return {
        ...buildUndoPatch(s),
        rig: {
          ...s.rig,
          mode: 'dolly',
          dolly: { ...s.rig.dolly, points: [...pts, nextPt] },
        },
      };
    }),

  updateDollyPoint: (index, pos) =>
    set((s) => ({
      ...buildUndoPatch(s, `dollyPin:${index}`),
      rig: {
        ...s.rig,
        dolly: {
          ...s.rig.dolly,
          points: s.rig.dolly.points.map((p, i) =>
            i === index
              ? {
                  x: clampFloor(pos.x, ROOM_SPEC.widthFt / 2),
                  y: 0,
                  z: clampFloor(pos.z, ROOM_SPEC.depthFt / 2),
                }
              : p
          ),
        },
      },
    })),

  removeDollyPoint: (index) =>
    set((s) => {
      if (s.rig.dolly.points.length <= 2) return s;
      return {
        ...buildUndoPatch(s),
        rig: {
          ...s.rig,
          dolly: {
            ...s.rig.dolly,
            points: s.rig.dolly.points.filter((_, i) => i !== index),
          },
        },
      };
    }),

  toggleDollyClosed: () =>
    set((s) => ({
      ...buildUndoPatch(s),
      rig: {
        ...s.rig,
        dolly: { ...s.rig.dolly, closed: !s.rig.dolly.closed },
      },
    })),

  updateOrbit: (patch) =>
    set((s) => ({
      ...buildUndoPatch(s, 'rig:orbit'),
      rig: { ...s.rig, orbit: { ...s.rig.orbit, ...patch } },
    })),

  updateCrane: (patch) =>
    set((s) => ({
      ...buildUndoPatch(s, 'rig:crane'),
      rig: { ...s.rig, crane: { ...s.rig.crane, ...patch } },
    })),

  updateHandheld: (patch) =>
    set((s) => ({
      ...buildUndoPatch(s),
      rig: { ...s.rig, handheld: { ...s.rig.handheld, ...patch } },
    })),

  applyFramingPreset: (preset) =>
    set((s) => {
      const sel = s.selected;
      const targetActor =
        (sel?.kind === 'actor'
          ? s.actors.find((a) => a.id === sel.id)
          : s.rig.lockedActorId
          ? s.actors.find((a) => a.id === s.rig.lockedActorId)
          : null) ?? s.actors[0];
      if (!targetActor) return s;

      const sol = solveFramingPreset(preset, targetActor, s.actors, s.optics);
      return {
        ...buildUndoPatch(s),
        rig: {
          ...s.rig,
          mode: 'tripod',
          position: sol.position,
          aimTarget: sol.aimTarget,
          rollDeg: 0,
          lockedActorId: targetActor.id,
        },
        optics: {
          ...s.optics,
          focalLengthMm: sol.focalLengthMm,
          focusDistanceFt: sol.focusDistanceFt,
        },
      };
    }),

  toggleSubjectLock: () =>
    set((s) => {
      const undoPatch = buildUndoPatch(s);
      if (s.rig.lockedActorId) {
        return { ...undoPatch, rig: { ...s.rig, lockedActorId: null } };
      }
      const sel = s.selected;
      const targetActor =
        (sel?.kind === 'actor'
          ? s.actors.find((a) => a.id === sel.id)
          : null) ?? s.actors[0];
      if (!targetActor) return s;
      return {
        ...undoPatch,
        rig: {
          ...s.rig,
          lockedActorId: targetActor.id,
          aimTarget: {
            x: targetActor.position.x,
            y: getActorEyelineY(targetActor) - 0.1,
            z: targetActor.position.z,
          },
        },
      };
    }),

  setSensor: (sensor) =>
    set((s) => ({ ...buildUndoPatch(s), optics: { ...s.optics, sensor } })),
  setFocalLengthMm: (focalLengthMm) =>
    set((s) => ({
      ...buildUndoPatch(s, 'optics:focal'),
      optics: { ...s.optics, focalLengthMm: Math.max(14, Math.min(200, focalLengthMm)) },
    })),
  setTStop: (tStop) =>
    set((s) => ({
      ...buildUndoPatch(s, 'optics:tstop'),
      optics: { ...s.optics, tStop: Math.max(1.4, Math.min(16, tStop)) },
    })),
  setFocusDistanceFt: (focusDistanceFt) =>
    set((s) => ({
      ...buildUndoPatch(s, 'optics:focus'),
      optics: {
        ...s.optics,
        autoFocusAim: false,
        focusDistanceFt: Math.max(1, Math.min(50, focusDistanceFt)),
      },
    })),
  setAspectRatio: (aspectRatio) =>
    set((s) => ({ ...buildUndoPatch(s), optics: { ...s.optics, aspectRatio } })),
  updateOptics: (patch) => set((s) => ({ optics: { ...s.optics, ...patch } })),

  togglePlay: () =>
    set((s) => ({
      timeline: { ...s.timeline, playing: !s.timeline.playing },
      lastRecordTime: !s.timeline.playing ? s.timeline.currentTime : null,
    })),
  setPlaying: (playing) =>
    set((s) => ({
      timeline: { ...s.timeline, playing },
      lastRecordTime: playing ? s.timeline.currentTime : null,
    })),
  toggleLoop: () =>
    set((s) => ({ timeline: { ...s.timeline, loop: !s.timeline.loop } })),
  seek: (t) =>
    set((s) => {
      const clamped = Math.max(0, Math.min(s.timeline.durationSec, t));
      const nextTimeline = { ...s.timeline, currentTime: clamped };
      const evaluated = evaluateStateAtTime(
        { rig: s.rig, optics: s.optics, timeline: nextTimeline },
        clamped
      );
      return {
        timeline: nextTimeline,
        rig: evaluated.rig,
        optics: evaluated.optics,
        lastRecordTime: clamped,
      };
    }),
  setDuration: (durationSec) =>
    set((s) => ({
      timeline: {
        ...s.timeline,
        durationSec,
        currentTime: Math.min(s.timeline.currentTime, durationSec),
      },
    })),
  setFps: (fps) => set((s) => ({ timeline: { ...s.timeline, fps } })),
  setGlobalAutoMode: (globalMode) =>
    set((s) => ({ timeline: { ...s.timeline, globalMode } })),
  setGroupAutoMode: (group, mode) =>
    set((s) => ({
      timeline: {
        ...s.timeline,
        groupModes: { ...s.timeline.groupModes, [group]: mode },
      },
    })),

  beginGesture: (lanes) =>
    set((s) => {
      const next = new Set(s.activeGestureLanes);
      lanes.forEach((l) => next.add(l));
      return { activeGestureLanes: next };
    }),

  endGesture: (lanes) =>
    set((s) => {
      const next = new Set(s.activeGestureLanes);
      let updatedLanes = s.timeline.lanes;
      let changed = false;

      for (const id of lanes) {
        next.delete(id);
        const lane = updatedLanes[id];
        const mode = resolveLaneMode(s.timeline, lane.group);
        if (s.timeline.playing && mode === 'touch' && lane.points.length > 1) {
          const val = readLiveLaneValue(s, id);
          updatedLanes = {
            ...updatedLanes,
            [id]: applyTouchReleaseBlend(lane, s.timeline.currentTime, val, 0.18),
          };
          changed = true;
        }
      }

      return {
        activeGestureLanes: next,
        timeline: changed ? { ...s.timeline, lanes: updatedLanes } : s.timeline,
      };
    }),

  advanceTimeline: (dtSec) =>
    set((s) => {
      if (!s.timeline.playing) return s;
      const isSinglePassRecording =
        s.mocap.phase === 'recording' || s.camRecord.phase === 'recording';
      const prevT = s.lastRecordTime ?? s.timeline.currentTime;
      let nextT = s.timeline.currentTime + dtSec;
      let stillPlaying: boolean = s.timeline.playing;

      if (nextT >= s.timeline.durationSec) {
        if (s.timeline.loop && !isSinglePassRecording) {
          nextT = nextT % s.timeline.durationSec;
        } else {
          nextT = s.timeline.durationSec;
          stillPlaying = false;
        }
      }

      const nextLanes = { ...s.timeline.lanes };
      const writingLanes = new Set<AutomationLaneId>();

      if (!isSinglePassRecording) {
        (Object.keys(nextLanes) as AutomationLaneId[]).forEach((id) => {
          const lane = nextLanes[id];
          const mode = resolveLaneMode(s.timeline, lane.group);
          const shouldWrite =
            mode === 'write' || (mode === 'touch' && s.activeGestureLanes.has(id));
          if (shouldWrite) {
            const relevant =
              mode === 'touch' ||
              id.startsWith('aim.') ||
              id.startsWith('lens.') ||
              id === 'rig.height' ||
              id === 'rig.roll' ||
              (s.rig.mode === 'tripod' && (id === 'rig.posX' || id === 'rig.posZ')) ||
              (s.rig.mode === 'dolly' && id === 'rig.dollyU') ||
              (s.rig.mode === 'orbit' && id === 'rig.orbitAzimuth') ||
              (s.rig.mode === 'crane' && (id === 'rig.craneSwing' || id === 'rig.craneBoom'));

            if (relevant) {
              writingLanes.add(id);
              const liveVal = readLiveLaneValue(s, id);
              nextLanes[id] = recordLaneSample(lane, nextT, liveVal, prevT, s.timeline.durationSec);
            }
          }
        });
      }

      const nextTimeline: TimelineState = {
        ...s.timeline,
        currentTime: nextT,
        playing: stillPlaying,
        lanes: nextLanes,
      };

      const evaluated = evaluateStateAtTime(
        { rig: s.rig, optics: s.optics, timeline: nextTimeline },
        nextT,
        writingLanes
      );

      return {
        timeline: nextTimeline,
        rig: evaluated.rig,
        optics: evaluated.optics,
        lastRecordTime: nextT,
      };
    }),

  smoothAutomationLane: (id) =>
    set((s) => ({
      ...buildUndoPatch(s),
      timeline: {
        ...s.timeline,
        lanes: {
          ...s.timeline.lanes,
          [id]: smoothLane(s.timeline.lanes[id], 2),
        },
      },
    })),

  trimAutomationLane: (id, startSec, endSec) =>
    set((s) => ({
      ...buildUndoPatch(s),
      timeline: {
        ...s.timeline,
        lanes: {
          ...s.timeline.lanes,
          [id]: trimLane(s.timeline.lanes[id], startSec, endSec),
        },
      },
    })),

  clearAutomationLane: (id) =>
    set((s) => ({
      ...buildUndoPatch(s),
      timeline: {
        ...s.timeline,
        lanes: {
          ...s.timeline.lanes,
          [id]: { ...s.timeline.lanes[id], points: [] },
        },
      },
    })),

  clearAllAutomation: () =>
    set((s) => ({
      ...buildUndoPatch(s),
      timeline: {
        ...s.timeline,
        lanes: createEmptyLanes(),
      },
    })),

  getSnapshot: () => {
    const s = get();
    return {
      takeName: s.takeName,
      actors: s.actors,
      props: s.props,
      lights: s.lights,
      houseLightIntensity: s.houseLightIntensity,
      optics: s.optics,
      rig: s.rig,
      timeline: { ...s.timeline, playing: false },
      cameraTracks: s.cameraTracks,
      cameraClips: s.cameraClips,
      monitorMode: s.monitorMode,
      audioMeta: s.audioMeta,
    };
  },

  exportProjectJson: () => {
    const snap = get().getSnapshot();
    const file: DirectorProjectFile = { version: 1, ...snap };
    return JSON.stringify(file, null, 2);
  },

  importProjectJson: (raw) => {
    try {
      const parsed = JSON.parse(raw) as LegacyProjectInput;
      const migrated = migrateSnapshot(parsed);
      if (!migrated) return false;
      set((s) => ({
        ...buildUndoPatch(s),
        ...migrated,
        cameraTracks: migrated.cameraTracks ?? createDefaultCameraTracks(),
        cameraClips: migrated.cameraClips ?? [],
        monitorMode: migrated.monitorMode ?? 'live',
        audioMeta: migrated.audioMeta ?? null,
        selected: null,
        selectedClipId: null,
        audio:
          migrated.audioMeta && s.audio.name !== migrated.audioMeta.name
            ? {
                ...INITIAL_AUDIO_STATE,
                volume: s.audio.volume,
                muted: s.audio.muted,
                missingRelinkName: migrated.audioMeta.name,
              }
            : s.audio,
      }));
      return true;
    } catch {
      return false;
    }
  },

  resetStudio: () => {
    stageAudioEngine.clear();
    const fresh = createStarterSnapshot();
    set((s) => ({
      ...buildUndoPatch(s),
      ...fresh,
      cameraTracks: fresh.cameraTracks ?? createDefaultCameraTracks(),
      cameraClips: [],
      monitorMode: 'live',
      audioMeta: null,
      selected: null,
      selectedClipId: null,
      activeGestureLanes: new Set(),
      lastRecordTime: null,
      mocap: { ...INITIAL_MOCAP_STATE },
      camRecord: { ...INITIAL_CAM_RECORD_STATE },
      audio: { ...INITIAL_AUDIO_STATE },
    }));
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  },
}));

if (typeof window !== 'undefined' && window.localStorage) {
  let saveTimer: number | null = null;
  useDirectorStore.subscribe((state) => {
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      try {
        const file: DirectorProjectFile = { version: 1, ...state.getSnapshot() };
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(file));
      } catch {
        // Ignore quota errors
      }
    }, 400);
  });
}
