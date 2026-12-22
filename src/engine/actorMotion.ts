import * as THREE from 'three';
import type {
  ActorBoneId,
  ActorExpressionState,
  ActorItem,
  ActorMotionClip,
  ActorPoseFrame,
  QuatTuple,
} from '../types/scene';
import { ACTOR_BONE_IDS, NEUTRAL_EXPRESSION, getRestPoseFrame } from './actorRig';

const IDENTITY_QUAT: QuatTuple = [0, 0, 0, 1];
const EXPRESSION_KEYS: ReadonlyArray<keyof ActorExpressionState> = [
  'blinkL',
  'blinkR',
  'eyeX',
  'eyeY',
  'browL',
  'browR',
  'browFurrow',
  'jawOpen',
  'mouthSmile',
  'mouthPucker',
  'gripL',
  'gripR',
];

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function compactExpression(ex: ActorExpressionState): ActorExpressionState {
  return {
    blinkL: round3(ex.blinkL),
    blinkR: round3(ex.blinkR),
    eyeX: round3(ex.eyeX),
    eyeY: round3(ex.eyeY),
    browL: round3(ex.browL),
    browR: round3(ex.browR),
    browFurrow: round3(ex.browFurrow),
    jawOpen: round3(ex.jawOpen),
    mouthSmile: round3(ex.mouthSmile),
    mouthPucker: round3(ex.mouthPucker),
    gripL: round3(ex.gripL),
    gripR: round3(ex.gripR),
  };
}

export function compactPoseFrame(frame: ActorPoseFrame): ActorPoseFrame {
  const bones = {} as Record<ActorBoneId, QuatTuple>;
  for (const id of ACTOR_BONE_IDS) {
    const q = frame.bones[id] ?? IDENTITY_QUAT;
    bones[id] = [round3(q[0]), round3(q[1]), round3(q[2]), round3(q[3])];
  }
  const out: ActorPoseFrame = {
    t: round3(frame.t),
    hipsYOffset: round3(frame.hipsYOffset),
    bones,
  };
  if (frame.hipsXOffset !== undefined && Math.abs(frame.hipsXOffset) > 0.001) {
    out.hipsXOffset = round3(frame.hipsXOffset);
  }
  if (frame.hipsZOffset !== undefined && Math.abs(frame.hipsZOffset) > 0.001) {
    out.hipsZOffset = round3(frame.hipsZOffset);
  }
  if (frame.expression) {
    out.expression = compactExpression(frame.expression);
  }
  return out;
}

export function interpolatePoseFrames(
  a: ActorPoseFrame,
  b: ActorPoseFrame,
  alpha: number,
  t: number
): ActorPoseFrame {
  const clamped = Math.max(0, Math.min(1, alpha));
  const bones = {} as Record<ActorBoneId, QuatTuple>;
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();

  for (const id of ACTOR_BONE_IDS) {
    const ta = a.bones[id] ?? IDENTITY_QUAT;
    const tb = b.bones[id] ?? IDENTITY_QUAT;
    qa.set(ta[0], ta[1], ta[2], ta[3]).normalize();
    qb.set(tb[0], tb[1], tb[2], tb[3]).normalize();
    qa.slerp(qb, clamped).normalize();
    bones[id] = [qa.x, qa.y, qa.z, qa.w];
  }

  const ax = a.hipsXOffset ?? 0;
  const bx = b.hipsXOffset ?? 0;
  const az = a.hipsZOffset ?? 0;
  const bz = b.hipsZOffset ?? 0;

  let expression: ActorExpressionState | undefined;
  if (a.expression || b.expression) {
    const ea = a.expression ?? NEUTRAL_EXPRESSION;
    const eb = b.expression ?? NEUTRAL_EXPRESSION;
    expression = { ...NEUTRAL_EXPRESSION };
    for (const k of EXPRESSION_KEYS) {
      expression[k] = ea[k] + (eb[k] - ea[k]) * clamped;
    }
  }

  return {
    t,
    hipsYOffset: a.hipsYOffset + (b.hipsYOffset - a.hipsYOffset) * clamped,
    hipsXOffset: ax + (bx - ax) * clamped,
    hipsZOffset: az + (bz - az) * clamped,
    bones,
    ...(expression ? { expression } : {}),
  };
}

/**
 * Evaluates an actor's pose at timeline timestamp `t`.
 * Holds first/last recorded frame cleanly outside the clip's recorded span.
 */
export function evaluateActorPoseAtTime(actor: ActorItem, t: number): ActorPoseFrame {
  const clip = actor.motionClip;
  if (!clip || clip.frames.length === 0) {
    return getRestPoseFrame(actor.pose, t);
  }
  const frames = clip.frames;
  if (frames.length === 1 || t <= frames[0].t) {
    return frames[0];
  }
  const last = frames[frames.length - 1];
  if (t >= last.t) {
    return last;
  }

  let lo = 0;
  let hi = frames.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid;
  }

  const a = frames[lo];
  const b = frames[hi];
  const span = b.t - a.t;
  if (span <= 1e-6) return b;
  const alpha = (t - a.t) / span;
  return interpolatePoseFrames(a, b, alpha, t);
}

/**
 * Gaussian-weighted hemisphere-aligned quaternion & expression smoothing pass, preserving endpoints.
 */
export function smoothActorMotionClip(
  clip: ActorMotionClip,
  windowRadius = 2
): ActorMotionClip {
  const frames = clip.frames;
  if (frames.length <= 2 || windowRadius <= 0) return clip;

  const sigma = Math.max(0.8, windowRadius * 0.65);
  const smoothed: ActorPoseFrame[] = frames.map((frame, i) => {
    if (i === 0 || i === frames.length - 1) return frame;

    const start = Math.max(0, i - windowRadius);
    const end = Math.min(frames.length - 1, i + windowRadius);

    let sumW = 0;
    let sumY = 0;
    let sumX = 0;
    let sumZ = 0;

    const boneAccum: Record<ActorBoneId, [number, number, number, number]> = {} as Record<
      ActorBoneId,
      [number, number, number, number]
    >;
    for (const id of ACTOR_BONE_IDS) {
      boneAccum[id] = [0, 0, 0, 0];
    }

    const hasExpr = Boolean(frame.expression);
    const exprAccum: Record<keyof ActorExpressionState, number> = {
      blinkL: 0,
      blinkR: 0,
      eyeX: 0,
      eyeY: 0,
      browL: 0,
      browR: 0,
      browFurrow: 0,
      jawOpen: 0,
      mouthSmile: 0,
      mouthPucker: 0,
      gripL: 0,
      gripR: 0,
    };

    for (let j = start; j <= end; j++) {
      const dist = j - i;
      const w = Math.exp(-(dist * dist) / (2 * sigma * sigma));
      const f = frames[j];
      sumW += w;
      sumY += f.hipsYOffset * w;
      sumX += (f.hipsXOffset ?? 0) * w;
      sumZ += (f.hipsZOffset ?? 0) * w;

      for (const id of ACTOR_BONE_IDS) {
        const ref = frame.bones[id] ?? IDENTITY_QUAT;
        const q = f.bones[id] ?? IDENTITY_QUAT;
        const dot = ref[0] * q[0] + ref[1] * q[1] + ref[2] * q[2] + ref[3] * q[3];
        const sign = dot < 0 ? -1 : 1;
        const acc = boneAccum[id];
        acc[0] += q[0] * sign * w;
        acc[1] += q[1] * sign * w;
        acc[2] += q[2] * sign * w;
        acc[3] += q[3] * sign * w;
      }

      if (hasExpr) {
        const ex = f.expression ?? NEUTRAL_EXPRESSION;
        for (const k of EXPRESSION_KEYS) {
          exprAccum[k] += ex[k] * w;
        }
      }
    }

    const bones = {} as Record<ActorBoneId, QuatTuple>;
    for (const id of ACTOR_BONE_IDS) {
      const acc = boneAccum[id];
      const len = Math.hypot(acc[0], acc[1], acc[2], acc[3]) || 1;
      bones[id] = [acc[0] / len, acc[1] / len, acc[2] / len, acc[3] / len];
    }

    let expression: ActorExpressionState | undefined;
    if (hasExpr) {
      expression = { ...NEUTRAL_EXPRESSION };
      for (const k of EXPRESSION_KEYS) {
        expression[k] = exprAccum[k] / sumW;
      }
    }

    return compactPoseFrame({
      t: frame.t,
      hipsYOffset: sumY / sumW,
      hipsXOffset: sumX / sumW,
      hipsZOffset: sumZ / sumW,
      bones,
      ...(expression ? { expression } : {}),
    });
  });

  return {
    ...clip,
    frames: smoothed,
  };
}
