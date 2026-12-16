import * as THREE from 'three';
import type {
  AutomationGroup,
  AutomationLane,
  AutomationLaneId,
  AutomationMode,
  AutomationPoint,
  CameraOpticsState,
  DirectorSceneSnapshot,
  RigState,
  TimelineState,
} from '../types/scene';
import { evaluateCameraRig } from './rigs';
import { evaluateSequenceAtTime } from './cameraClips';

export const LANE_META: Record<
  AutomationLaneId,
  { group: AutomationGroup; label: string; color: string; min: number; max: number; unit: string }
> = {
  'rig.dollyU': { group: 'rig', label: 'Dolly Track', color: '#f59e0b', min: 0, max: 1, unit: '%' },
  'rig.posX': { group: 'rig', label: 'Cam X', color: '#fb923c', min: -15, max: 15, unit: 'ft' },
  'rig.posZ': { group: 'rig', label: 'Cam Z', color: '#fbbf24', min: -15, max: 15, unit: 'ft' },
  'rig.height': { group: 'rig', label: 'Pedestal Y', color: '#eab308', min: 0.8, max: 13.4, unit: 'ft' },
  'rig.orbitAzimuth': { group: 'rig', label: 'Orbit Angle', color: '#f97316', min: -360, max: 360, unit: '°' },
  'rig.craneSwing': { group: 'rig', label: 'Crane Swing', color: '#f97316', min: -180, max: 180, unit: '°' },
  'rig.craneBoom': { group: 'rig', label: 'Crane Boom', color: '#facc15', min: -20, max: 65, unit: '°' },
  'rig.roll': { group: 'rig', label: 'Dutch Roll', color: '#fde047', min: -45, max: 45, unit: '°' },
  'aim.x': { group: 'aim', label: 'Aim X', color: '#38bdf8', min: -15, max: 15, unit: 'ft' },
  'aim.y': { group: 'aim', label: 'Aim Y', color: '#0ea5e9', min: 0, max: 12, unit: 'ft' },
  'aim.z': { group: 'aim', label: 'Aim Z', color: '#7dd3fc', min: -15, max: 15, unit: 'ft' },
  'lens.focalLengthMm': { group: 'lens', label: 'Focal Length', color: '#a78bfa', min: 14, max: 200, unit: 'mm' },
  'lens.focusDistanceFt': { group: 'lens', label: 'Rack Focus', color: '#34d399', min: 1, max: 40, unit: 'ft' },
  'lens.tStop': { group: 'lens', label: 'Aperture T', color: '#f472b6', min: 1.4, max: 16, unit: 'T' },
};

export function createEmptyLanes(): Record<AutomationLaneId, AutomationLane> {
  const result = {} as Record<AutomationLaneId, AutomationLane>;
  (Object.keys(LANE_META) as AutomationLaneId[]).forEach((id) => {
    result[id] = { id, group: LANE_META[id].group, points: [] };
  });
  return result;
}

export function resolveLaneMode(
  timeline: TimelineState,
  group: AutomationGroup
): AutomationMode {
  const gMode = timeline.groupModes[group];
  if (gMode !== 'off') return gMode;
  return timeline.globalMode;
}

export function evaluateLane(
  lane: AutomationLane,
  t: number,
  fallback: number
): number {
  const pts = lane.points;
  if (pts.length === 0) return fallback;
  if (pts.length === 1 || t <= pts[0].t) return pts[0].v;
  const last = pts[pts.length - 1];
  if (t >= last.t) return last.v;

  // Binary search for bracketing interval
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  const span = b.t - a.t;
  if (span <= 1e-6) return b.v;
  const alpha = (t - a.t) / span;
  return a.v + (b.v - a.v) * alpha;
}

const MIN_SAMPLE_DT = 1 / 60;

/**
 * Records a live sample into an automation lane, overwriting existing samples in (prevT, t]
 * (including loop wrap-around when prevT > t).
 */
export function recordLaneSample(
  lane: AutomationLane,
  t: number,
  v: number,
  prevT: number | null,
  durationSec: number
): AutomationLane {
  const clampedT = Math.max(0, Math.min(durationSec, t));
  const kept: AutomationPoint[] = [];

  for (const pt of lane.points) {
    if (prevT !== null) {
      if (prevT <= clampedT) {
        if (pt.t > prevT && pt.t <= clampedT + 1e-5) continue;
      } else {
        // Loop wrap: overwrite (prevT, duration] and [0, clampedT]
        if (pt.t > prevT || pt.t <= clampedT + 1e-5) continue;
      }
    } else if (Math.abs(pt.t - clampedT) < MIN_SAMPLE_DT * 0.5) {
      continue;
    }
    kept.push(pt);
  }

  kept.push({ t: clampedT, v });
  kept.sort((a, b) => a.t - b.t);

  // Deduplicate points closer than MIN_SAMPLE_DT except endpoints
  const compacted: AutomationPoint[] = [];
  for (let i = 0; i < kept.length; i++) {
    const cur = kept[i];
    if (
      compacted.length > 0 &&
      i < kept.length - 1 &&
      Math.abs(cur.t - compacted[compacted.length - 1].t) < MIN_SAMPLE_DT * 0.4
    ) {
      compacted[compacted.length - 1] = cur;
    } else {
      compacted.push(cur);
    }
  }

  return { ...lane, points: compacted };
}

/**
 * Crossfades points immediately following a Touch gesture release back to previously recorded values
 * so releasing a fader/drag does not pop abruptly.
 */
export function applyTouchReleaseBlend(
  lane: AutomationLane,
  releaseT: number,
  releasedValue: number,
  blendSec = 0.18
): AutomationLane {
  if (lane.points.length < 2 || blendSec <= 0) return lane;
  const endT = releaseT + blendSec;
  const blended = lane.points.map((pt) => {
    if (pt.t > releaseT && pt.t <= endT) {
      const alpha = (pt.t - releaseT) / blendSec;
      const smoothAlpha = alpha * alpha * (3 - 2 * alpha);
      return { t: pt.t, v: releasedValue + (pt.v - releasedValue) * smoothAlpha };
    }
    return pt;
  });
  return { ...lane, points: blended };
}

/**
 * Gaussian weighted moving-average smoothing pass preserving first and last points.
 */
export function smoothLane(lane: AutomationLane, windowRadius = 2): AutomationLane {
  const pts = lane.points;
  if (pts.length <= 2 || windowRadius <= 0) return lane;
  const sigma = Math.max(0.8, windowRadius * 0.65);
  const out: AutomationPoint[] = pts.map((pt, i) => {
    if (i === 0 || i === pts.length - 1) return { ...pt };
    let sumW = 0;
    let sumV = 0;
    const start = Math.max(0, i - windowRadius);
    const end = Math.min(pts.length - 1, i + windowRadius);
    for (let j = start; j <= end; j++) {
      const dist = j - i;
      const w = Math.exp(-(dist * dist) / (2 * sigma * sigma));
      sumW += w;
      sumV += pts[j].v * w;
    }
    return { t: pt.t, v: sumV / sumW };
  });
  return { ...lane, points: out };
}

export function trimLane(
  lane: AutomationLane,
  startSec: number,
  endSec: number
): AutomationLane {
  if (lane.points.length === 0) return lane;
  const s = Math.min(startSec, endSec);
  const e = Math.max(startSec, endSec);
  const startVal = evaluateLane(lane, s, lane.points[0].v);
  const endVal = evaluateLane(lane, e, lane.points[lane.points.length - 1].v);
  const inner = lane.points.filter((p) => p.t > s && p.t < e);
  return {
    ...lane,
    points: [{ t: s, v: startVal }, ...inner, { t: e, v: endVal }],
  };
}

export function thinLane(lane: AutomationLane, epsilon = 0.002): AutomationLane {
  const pts = lane.points;
  if (pts.length <= 2) return lane;
  const out: AutomationPoint[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = out[out.length - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const span = next.t - prev.t;
    const interp =
      span > 1e-6 ? prev.v + ((next.v - prev.v) * (cur.t - prev.t)) / span : prev.v;
    if (Math.abs(cur.v - interp) > epsilon) {
      out.push(cur);
    }
  }
  out.push(pts[pts.length - 1]);
  return { ...lane, points: out };
}

/**
 * Evaluates a snapshot's rig + optics at any timeline timestamp `t` using recorded automation lanes.
 */
export function evaluateStateAtTime(
  state: Pick<DirectorSceneSnapshot, 'rig' | 'optics' | 'timeline'>,
  t: number,
  skipLanes?: Set<AutomationLaneId>
): { rig: RigState; optics: CameraOpticsState } {
  const { timeline } = state;
  const lanes = timeline.lanes;

  const read = (id: AutomationLaneId, fallback: number): number => {
    if (skipLanes && skipLanes.has(id)) return fallback;
    const lane = lanes[id];
    if (!lane || lane.points.length === 0) return fallback;
    const mode = resolveLaneMode(timeline, lane.group);
    if (mode === 'off') return fallback;
    return evaluateLane(lane, t, fallback);
  };

  const rig: RigState = {
    ...state.rig,
    position: {
      x: read('rig.posX', state.rig.position.x),
      y: read('rig.height', state.rig.position.y),
      z: read('rig.posZ', state.rig.position.z),
    },
    aimTarget: {
      x: read('aim.x', state.rig.aimTarget.x),
      y: read('aim.y', state.rig.aimTarget.y),
      z: read('aim.z', state.rig.aimTarget.z),
    },
    rollDeg: read('rig.roll', state.rig.rollDeg),
    dolly: {
      ...state.rig.dolly,
      progress: Math.max(0, Math.min(1, read('rig.dollyU', state.rig.dolly.progress))),
    },
    orbit: {
      ...state.rig.orbit,
      azimuthDeg: read('rig.orbitAzimuth', state.rig.orbit.azimuthDeg),
    },
    crane: {
      ...state.rig.crane,
      swingDeg: read('rig.craneSwing', state.rig.crane.swingDeg),
      boomDeg: read('rig.craneBoom', state.rig.crane.boomDeg),
    },
  };

  const optics: CameraOpticsState = {
    ...state.optics,
    focalLengthMm: Math.max(14, Math.min(200, read('lens.focalLengthMm', state.optics.focalLengthMm))),
    focusDistanceFt: Math.max(1, Math.min(50, read('lens.focusDistanceFt', state.optics.focusDistanceFt))),
    tStop: Math.max(1.4, Math.min(16, read('lens.tStop', state.optics.tStop))),
  };

  return { rig, optics };
}

export interface CameraTimelineSample {
  frame: number;
  t: number;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  focalLengthMm: number;
  focusDistanceFt: number;
  tStop: number;
}

/**
 * Deterministic timeline sampler used by both verification tests and 24/30fps .glb / Blender .py export.
 */
export function sampleCameraTimeline(
  state: Pick<
    DirectorSceneSnapshot,
    'rig' | 'optics' | 'timeline' | 'cameraTracks' | 'cameraClips' | 'monitorMode'
  >,
  fpsOverride?: number
): CameraTimelineSample[] {
  const fps = fpsOverride ?? state.timeline.fps;
  const duration = Math.max(0.5, state.timeline.durationSec);
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const samples: CameraTimelineSample[] = [];
  const useSequence =
    state.monitorMode === 'edit' &&
    Array.isArray(state.cameraTracks) &&
    Array.isArray(state.cameraClips) &&
    state.cameraClips.length > 0;

  for (let frame = 0; frame <= totalFrames; frame++) {
    const t = Math.min(duration, frame / fps);

    if (useSequence) {
      const hit = evaluateSequenceAtTime(state.cameraTracks!, state.cameraClips!, t);
      if (hit) {
        const s = hit.sample;
        samples.push({
          frame,
          t,
          position: new THREE.Vector3(s.pos[0], s.pos[1], s.pos[2]),
          quaternion: new THREE.Quaternion(s.quat[0], s.quat[1], s.quat[2], s.quat[3]),
          focalLengthMm: s.focalLengthMm,
          focusDistanceFt: s.focusDistanceFt,
          tStop: s.tStop,
        });
        continue;
      }
    }

    const evaluated = evaluateStateAtTime(state, t);
    const rigPose = evaluateCameraRig(evaluated.rig, t);
    const focusDistanceFt = evaluated.optics.autoFocusAim
      ? Math.max(1, rigPose.focusDistToAimFt)
      : evaluated.optics.focusDistanceFt;

    samples.push({
      frame,
      t,
      position: rigPose.position.clone(),
      quaternion: rigPose.quaternion.clone(),
      focalLengthMm: evaluated.optics.focalLengthMm,
      focusDistanceFt,
      tStop: evaluated.optics.tStop,
    });
  }

  return samples;
}
