import * as THREE from 'three';
import type {
  CameraClip,
  CameraTakeSample,
  CameraTrack,
} from '../types/scene';

export const CAMERA_CLIP_COLORS = [
  '#38bdf8',
  '#a78bfa',
  '#f59e0b',
  '#34d399',
  '#f472b6',
  '#fb923c',
] as const;

export const MIN_CLIP_DURATION_SEC = 0.2;

export function createDefaultCameraTracks(): CameraTrack[] {
  return [
    { id: 'v1', name: 'V1', muted: false },
    { id: 'v2', name: 'V2', muted: false },
    { id: 'v3', name: 'V3', muted: false },
  ];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round5(n: number): number {
  return Math.round(n * 100000) / 100000;
}

function round6(n: number): number {
  return Math.round(n * 1000000) / 1000000;
}

export function compactCameraSample(s: CameraTakeSample): CameraTakeSample {
  const qLen = Math.hypot(s.quat[0], s.quat[1], s.quat[2], s.quat[3]) || 1;
  return {
    t: round5(s.t),
    pos: [round5(s.pos[0]), round5(s.pos[1]), round5(s.pos[2])],
    quat: [
      round6(s.quat[0] / qLen),
      round6(s.quat[1] / qLen),
      round6(s.quat[2] / qLen),
      round6(s.quat[3] / qLen),
    ],
    aim: [round5(s.aim[0]), round5(s.aim[1]), round5(s.aim[2])],
    focalLengthMm: round5(s.focalLengthMm),
    focusDistanceFt: round5(s.focusDistanceFt),
    tStop: round5(s.tStop),
    sensor: s.sensor,
    aspectRatio: s.aspectRatio,
  };
}

/**
 * Light Gaussian post-capture smoothing pass for recorded camera takes:
 * removes raw mouse/trackpad pixel staircasing while preserving endpoints and crisp prime-lens step swaps.
 */
export function smoothCameraSamples(
  samples: CameraTakeSample[],
  windowRadius = 2
): CameraTakeSample[] {
  if (samples.length <= 2 || windowRadius <= 0) return samples;
  const sigma = 1.1;

  return samples.map((cur, i) => {
    if (i === 0 || i === samples.length - 1) return cur;

    const start = Math.max(0, i - windowRadius);
    const end = Math.min(samples.length - 1, i + windowRadius);

    let sumW = 0;
    let px = 0;
    let py = 0;
    let pz = 0;
    let ax = 0;
    let ay = 0;
    let az = 0;
    let qx = 0;
    let qy = 0;
    let qz = 0;
    let qw = 0;
    let focus = 0;
    let tStop = 0;
    let focal = 0;

    // Detect discrete prime-lens swap (> 3mm step) within neighborhood
    let hasPrimeJump = false;
    for (let j = Math.max(1, start); j <= end; j++) {
      if (Math.abs(samples[j].focalLengthMm - samples[j - 1].focalLengthMm) > 3) {
        hasPrimeJump = true;
        break;
      }
    }

    for (let j = start; j <= end; j++) {
      const dist = j - i;
      const w = Math.exp(-(dist * dist) / (2 * sigma * sigma));
      const s = samples[j];
      sumW += w;

      px += s.pos[0] * w;
      py += s.pos[1] * w;
      pz += s.pos[2] * w;
      ax += s.aim[0] * w;
      ay += s.aim[1] * w;
      az += s.aim[2] * w;
      focus += s.focusDistanceFt * w;
      tStop += s.tStop * w;
      focal += s.focalLengthMm * w;

      const dot =
        cur.quat[0] * s.quat[0] +
        cur.quat[1] * s.quat[1] +
        cur.quat[2] * s.quat[2] +
        cur.quat[3] * s.quat[3];
      const sign = dot < 0 ? -1 : 1;
      qx += s.quat[0] * sign * w;
      qy += s.quat[1] * sign * w;
      qz += s.quat[2] * sign * w;
      qw += s.quat[3] * sign * w;
    }

    const qLen = Math.hypot(qx, qy, qz, qw) || 1;
    return compactCameraSample({
      ...cur,
      pos: [px / sumW, py / sumW, pz / sumW],
      aim: [ax / sumW, ay / sumW, az / sumW],
      quat: [qx / qLen, qy / qLen, qz / qLen, qw / qLen],
      focusDistanceFt: focus / sumW,
      tStop: tStop / sumW,
      focalLengthMm: hasPrimeJump ? cur.focalLengthMm : focal / sumW,
    });
  });
}

function cubicHermiteScalar(
  pPrev: number,
  tPrev: number,
  p0: number,
  t0: number,
  p1: number,
  t1: number,
  pNext: number,
  tNext: number,
  u: number
): number {
  const dt = t1 - t0;
  if (dt <= 1e-6) return p1;

  const span0 = t1 - tPrev;
  const v0 = span0 > 1e-6 ? (p1 - pPrev) / span0 : (p1 - p0) / dt;
  const span1 = tNext - t0;
  const v1 = span1 > 1e-6 ? (pNext - p0) / span1 : (p1 - p0) / dt;

  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  return h00 * p0 + h10 * (v0 * dt) + h01 * p1 + h11 * (v1 * dt);
}

export function evaluateCameraClipAtLocalTime(
  clip: CameraClip,
  localT: number
): CameraTakeSample | null {
  const samples = clip.samples;
  if (!samples || samples.length === 0) return null;
  if (samples.length === 1 || localT <= samples[0].t) return samples[0];
  const last = samples[samples.length - 1];
  if (localT >= last.t) return last;

  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= localT) lo = mid;
    else hi = mid;
  }

  const prev = samples[Math.max(0, lo - 1)];
  const a = samples[lo];
  const b = samples[hi];
  const next = samples[Math.min(samples.length - 1, hi + 1)];
  const span = b.t - a.t;
  if (span <= 1e-6) return b;
  const alpha = Math.max(0, Math.min(1, (localT - a.t) / span));

  const qa = new THREE.Quaternion(a.quat[0], a.quat[1], a.quat[2], a.quat[3]).normalize();
  const qb = new THREE.Quaternion(b.quat[0], b.quat[1], b.quat[2], b.quat[3]).normalize();
  qa.slerp(qb, alpha).normalize();

  const interpVec3 = (
    k: 'pos' | 'aim'
  ): [number, number, number] => [
    cubicHermiteScalar(prev[k][0], prev.t, a[k][0], a.t, b[k][0], b.t, next[k][0], next.t, alpha),
    cubicHermiteScalar(prev[k][1], prev.t, a[k][1], a.t, b[k][1], b.t, next[k][1], next.t, alpha),
    cubicHermiteScalar(prev[k][2], prev.t, a[k][2], a.t, b[k][2], b.t, next[k][2], next.t, alpha),
  ];

  const lerp = (u: number, v: number) => u + (v - u) * alpha;
  return {
    t: localT,
    pos: interpVec3('pos'),
    quat: [qa.x, qa.y, qa.z, qa.w],
    aim: interpVec3('aim'),
    focalLengthMm: lerp(a.focalLengthMm, b.focalLengthMm),
    focusDistanceFt: lerp(a.focusDistanceFt, b.focusDistanceFt),
    tStop: lerp(a.tStop, b.tStop),
    sensor: alpha < 0.5 ? a.sensor : b.sensor,
    aspectRatio: alpha < 0.5 ? a.aspectRatio : b.aspectRatio,
  };
}

export interface EvaluatedSequenceHit {
  track: CameraTrack;
  clip: CameraClip;
  sample: CameraTakeSample;
}

/**
 * Evaluates stacked multi-cam V-tracks (Premiere style):
 * scans from topmost track (highest index) down to V1, skipping muted tracks,
 * and returns the topmost clip covering timestamp `t`.
 */
export function evaluateSequenceAtTime(
  tracks: CameraTrack[],
  clips: CameraClip[],
  t: number
): EvaluatedSequenceHit | null {
  if (tracks.length === 0 || clips.length === 0) return null;

  for (let i = tracks.length - 1; i >= 0; i--) {
    const track = tracks[i];
    if (track.muted) continue;

    // Prefer a clip where startSec <= t < endSec so adjacent butt-spliced clips cut cleanly
    let matched: CameraClip | null = null;
    for (const clip of clips) {
      if (clip.trackId !== track.id) continue;
      if (t >= clip.startSec - 1e-5 && t < clip.endSec - 1e-5) {
        matched = clip;
        break;
      }
    }
    // Fallback for exact clip end boundary (e.g., t === durationSec)
    if (!matched) {
      for (const clip of clips) {
        if (clip.trackId !== track.id) continue;
        if (t >= clip.startSec - 1e-5 && t <= clip.endSec + 1e-5) {
          matched = clip;
          break;
        }
      }
    }

    if (matched) {
      const localT = matched.sourceOffsetSec + Math.max(0, t - matched.startSec);
      const sample = evaluateCameraClipAtLocalTime(matched, localT);
      if (sample) {
        return { track, clip: matched, sample };
      }
    }
  }

  return null;
}

/**
 * Trims a camera clip's start and/or end on the timeline while preserving exact sync
 * via `sourceOffsetSec` and clamping to the clip's recorded source bounds.
 */
export function trimCameraClip(
  clip: CameraClip,
  nextStartSec: number,
  nextEndSec: number,
  timelineDurationSec: number
): CameraClip {
  const minAllowedStart = Math.max(0, clip.startSec - clip.sourceOffsetSec);
  const maxAllowedEnd = Math.min(
    timelineDurationSec,
    clip.startSec + (clip.sourceDurationSec - clip.sourceOffsetSec)
  );

  let start = Math.max(minAllowedStart, Math.min(nextStartSec, nextEndSec - MIN_CLIP_DURATION_SEC));
  let end = Math.min(maxAllowedEnd, Math.max(nextEndSec, start + MIN_CLIP_DURATION_SEC));

  if (end - start < MIN_CLIP_DURATION_SEC) {
    start = Math.max(minAllowedStart, end - MIN_CLIP_DURATION_SEC);
  }

  const deltaStart = start - clip.startSec;
  const nextSourceOffset = Math.max(0, clip.sourceOffsetSec + deltaStart);

  return {
    ...clip,
    startSec: round3(start),
    endSec: round3(end),
    sourceOffsetSec: round3(nextSourceOffset),
  };
}

/**
 * Splits a camera clip at `splitT` into two seamlessly continuous clips
 * preserving exact `sourceOffsetSec` continuity on the right half.
 */
export function splitCameraClipAtTime(
  clip: CameraClip,
  splitT: number,
  rightId: string
): [CameraClip, CameraClip] | null {
  if (splitT <= clip.startSec + 0.15 || splitT >= clip.endSec - 0.15) {
    return null;
  }
  const t = round3(splitT);
  const left: CameraClip = {
    ...clip,
    endSec: t,
  };
  const right: CameraClip = {
    ...clip,
    id: rightId,
    startSec: t,
    sourceOffsetSec: round3(clip.sourceOffsetSec + (t - clip.startSec)),
  };
  return [left, right];
}

// --- Non-reactive 60fps live camera capture buffer (driven by StageViewportEngine) ---

const TARGET_CAM_FPS = 60;
const MIN_CAM_SAMPLE_DT = 1 / TARGET_CAM_FPS - 0.002;

let captureBuffer: CameraTakeSample[] = [];
let lastCaptureT = -1;

export function resetCameraCaptureBuffer(): void {
  captureBuffer = [];
  lastCaptureT = -1;
}

export function appendCameraCaptureSample(
  sample: Omit<CameraTakeSample, 't'>,
  timelineT: number
): number {
  if (captureBuffer.length > 0 && timelineT - lastCaptureT < MIN_CAM_SAMPLE_DT) {
    return captureBuffer.length;
  }
  lastCaptureT = timelineT;
  captureBuffer.push(compactCameraSample({ ...sample, t: timelineT }));
  return captureBuffer.length;
}

export function takeCameraCaptureBuffer(): CameraTakeSample[] {
  const out = [...captureBuffer].sort((a, b) => a.t - b.t);
  captureBuffer = [];
  lastCaptureT = -1;
  return out;
}
