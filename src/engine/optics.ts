import type {
  ActorItem,
  AspectRatioPreset,
  CameraOpticsState,
  FramingPreset,
  SensorFormat,
  Vec3,
} from '../types/scene';
import { ROOM_SPEC } from '../types/scene';

export interface SensorGateSpec {
  widthMm: number;
  heightMm: number;
  label: string;
  shortLabel: string;
}

export const SENSOR_GATES: Record<SensorFormat, SensorGateSpec> = {
  full_frame: {
    widthMm: 36,
    heightMm: 24,
    label: 'Full Frame (36×24mm)',
    shortLabel: 'FF',
  },
  super35: {
    widthMm: 24.89,
    heightMm: 18.66,
    label: 'Super35 (24.89×18.66mm)',
    shortLabel: 'S35',
  },
};

export const PRIME_FOCAL_LENGTHS = [18, 24, 35, 50, 85, 135] as const;

export const ASPECT_RATIOS: Record<AspectRatioPreset, number> = {
  '2.39:1': 2.39,
  '1.85:1': 1.85,
  '16:9': 16 / 9,
  '4:3': 4 / 3,
};

export const FT_TO_MM = 304.8;
export const FT_TO_M = 0.3048;

export function focalLengthToVerticalFovDeg(
  focalLengthMm: number,
  sensor: SensorFormat
): number {
  const f = Math.max(8, focalLengthMm);
  const h = SENSOR_GATES[sensor].heightMm;
  return (2 * Math.atan(h / (2 * f)) * 180) / Math.PI;
}

export function focalLengthToHorizontalFovDeg(
  focalLengthMm: number,
  sensor: SensorFormat
): number {
  const f = Math.max(8, focalLengthMm);
  const w = SENSOR_GATES[sensor].widthMm;
  return (2 * Math.atan(w / (2 * f)) * 180) / Math.PI;
}

/**
 * Exact thin-lens Circle of Confusion diameter in millimeters on the sensor plane.
 */
export function computeCocMm(
  focalLengthMm: number,
  tStop: number,
  focusDistanceFt: number,
  objectDistanceFt: number
): number {
  const f = Math.max(8, focalLengthMm);
  const N = Math.max(1.0, tStop);
  const dMm = Math.max(f + 10, focusDistanceFt * FT_TO_MM);
  const zMm = Math.max(10, objectDistanceFt * FT_TO_MM);
  return Math.abs((f * f * (dMm - zMm)) / (N * zMm * (dMm - f)));
}

export function getActorEyelineY(actor: ActorItem): number {
  return actor.pose === 'sitting' ? 3.75 : 5.35;
}

export function getActorCenterY(actor: ActorItem): number {
  return actor.pose === 'sitting' ? 2.6 : 3.3;
}

export function clampCameraToRoom(p: Vec3): Vec3 {
  const halfW = ROOM_SPEC.widthFt / 2 - 0.8;
  const halfD = ROOM_SPEC.depthFt / 2 - 0.8;
  return {
    x: Math.max(-halfW, Math.min(halfW, p.x)),
    y: Math.max(0.8, Math.min(ROOM_SPEC.heightFt - 0.6, p.y)),
    z: Math.max(-halfD, Math.min(halfD, p.z)),
  };
}

export interface FramingSolution {
  position: Vec3;
  aimTarget: Vec3;
  focalLengthMm: number;
  focusDistanceFt: number;
}

function dist3(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Solves camera position, aim target, and focus distance for a classic cinematography framing preset
 * relative to a selected actor (and optional foreground actor for OTS).
 */
export function solveFramingPreset(
  preset: FramingPreset,
  targetActor: ActorItem,
  allActors: ActorItem[],
  optics: CameraOpticsState
): FramingSolution {
  const eyeY = getActorEyelineY(targetActor);
  const centerY = getActorCenterY(targetActor);
  const fwdX = Math.sin(targetActor.rotationY);
  const fwdZ = Math.cos(targetActor.rotationY);
  const rightX = Math.cos(targetActor.rotationY);
  const rightZ = -Math.sin(targetActor.rotationY);

  let focalLengthMm = optics.focalLengthMm;
  let aimTarget: Vec3 = { x: targetActor.position.x, y: eyeY, z: targetActor.position.z };
  let rawPos: Vec3;

  const distForVerticalSpan = (spanFt: number, fMm: number): number => {
    const vFovRad = (focalLengthToVerticalFovDeg(fMm, optics.sensor) * Math.PI) / 180;
    return spanFt / (2 * Math.tan(vFovRad / 2));
  };

  switch (preset) {
    case 'CU': {
      focalLengthMm = Math.max(50, Math.min(135, optics.focalLengthMm < 50 ? 85 : optics.focalLengthMm));
      const d = Math.max(2.6, Math.min(12, distForVerticalSpan(1.85, focalLengthMm)));
      aimTarget = { x: targetActor.position.x, y: eyeY - 0.1, z: targetActor.position.z };
      rawPos = {
        x: targetActor.position.x + fwdX * d + rightX * (d * 0.14),
        y: eyeY - 0.05,
        z: targetActor.position.z + fwdZ * d + rightZ * (d * 0.14),
      };
      break;
    }
    case 'MS': {
      focalLengthMm = optics.focalLengthMm < 28 ? 50 : optics.focalLengthMm;
      const d = Math.max(4.0, Math.min(14, distForVerticalSpan(4.0, focalLengthMm)));
      aimTarget = { x: targetActor.position.x, y: eyeY - 0.9, z: targetActor.position.z };
      rawPos = {
        x: targetActor.position.x + fwdX * d + rightX * (d * 0.18),
        y: eyeY - 0.4,
        z: targetActor.position.z + fwdZ * d + rightZ * (d * 0.18),
      };
      break;
    }
    case 'WS': {
      focalLengthMm = optics.focalLengthMm > 50 ? 24 : optics.focalLengthMm;
      const d = Math.max(7.5, Math.min(18, distForVerticalSpan(8.2, focalLengthMm)));
      aimTarget = { x: targetActor.position.x, y: centerY, z: targetActor.position.z };
      rawPos = {
        x: targetActor.position.x + fwdX * d + rightX * (d * 0.22),
        y: 4.8,
        z: targetActor.position.z + fwdZ * d + rightZ * (d * 0.22),
      };
      break;
    }
    case 'OTS': {
      focalLengthMm = optics.focalLengthMm < 35 ? 50 : optics.focalLengthMm;
      const other = allActors.find((a) => a.id !== targetActor.id);
      aimTarget = { x: targetActor.position.x, y: eyeY - 0.15, z: targetActor.position.z };
      if (other) {
        const dx = other.position.x - targetActor.position.x;
        const dz = other.position.z - targetActor.position.z;
        const len = Math.max(0.01, Math.hypot(dx, dz));
        const ux = dx / len;
        const uz = dz / len;
        // Perpendicular shoulder offset
        const sx = -uz;
        const sz = ux;
        const otherEyeY = getActorEyelineY(other);
        rawPos = {
          x: other.position.x + ux * 2.4 + sx * 1.15,
          y: otherEyeY - 0.1,
          z: other.position.z + uz * 2.4 + sz * 1.15,
        };
      } else {
        rawPos = {
          x: targetActor.position.x + fwdX * 6.0 - rightX * 2.4,
          y: eyeY,
          z: targetActor.position.z + fwdZ * 6.0 - rightZ * 2.4,
        };
      }
      break;
    }
    case 'LOW_ANGLE': {
      focalLengthMm = optics.focalLengthMm > 50 ? 24 : optics.focalLengthMm;
      aimTarget = { x: targetActor.position.x, y: eyeY - 0.2, z: targetActor.position.z };
      rawPos = {
        x: targetActor.position.x + fwdX * 6.5 + rightX * 1.8,
        y: 1.9,
        z: targetActor.position.z + fwdZ * 6.5 + rightZ * 1.8,
      };
      break;
    }
    case 'BIRD_EYE': {
      focalLengthMm = optics.focalLengthMm > 50 ? 24 : optics.focalLengthMm;
      aimTarget = { x: targetActor.position.x, y: 1.0, z: targetActor.position.z };
      rawPos = {
        x: targetActor.position.x + fwdX * 0.6,
        y: 12.8,
        z: targetActor.position.z + fwdZ * 0.6,
      };
      break;
    }
  }

  const position = clampCameraToRoom(rawPos);
  const focusDistanceFt = Math.max(1.0, Number(dist3(position, aimTarget).toFixed(2)));
  return {
    position,
    aimTarget,
    focalLengthMm,
    focusDistanceFt,
  };
}
