import * as THREE from 'three';

export interface OneEuroParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

export type FilterZone = 'core' | 'head' | 'limb';

/**
 * Maps a user-facing Smoothness slider [0..1] (0 = Crisp 2-inch detail, 0.5 = Balanced, 1 = Silky)
 * into One-Euro Filter parameters.
 */
export function smoothnessToFilterParams(smoothness: number): OneEuroParams {
  const s = Math.max(0, Math.min(1, smoothness));
  // Lower minCutoff = steadier at rest; lower beta = silkier during motion
  const minCutoff = 2.4 - s * 1.85; // 2.4 Hz (crisp) -> 0.55 Hz (silky)
  const beta = 1.6 - s * 1.35; // 1.6 (snappy) -> 0.25 (silky)
  return {
    minCutoff,
    beta,
    dCutoff: 1.0,
  };
}

/**
 * Per-zone One-Euro tuning:
 * - 'core' (hips, spine, abdomen, chest, clavicles): heavier & grounded at rest
 * - 'head' (neck, head): fast response to micro-nods & glances
 * - 'limb' (arms, hands, legs, feet): balanced crisp tracking for 2-inch brush strokes
 */
export function smoothnessToZoneFilterParams(
  smoothness: number,
  zone: FilterZone
): OneEuroParams {
  const base = smoothnessToFilterParams(smoothness);
  if (zone === 'core') {
    return {
      minCutoff: base.minCutoff * 0.55,
      beta: base.beta * 0.65,
      dCutoff: base.dCutoff,
    };
  }
  if (zone === 'head') {
    return {
      minCutoff: base.minCutoff * 1.15,
      beta: base.beta * 1.55,
      dCutoff: base.dCutoff,
    };
  }
  return {
    minCutoff: base.minCutoff,
    beta: base.beta * 1.25,
    dCutoff: base.dCutoff,
  };
}

function smoothingAlpha(cutoffHz: number, dtSec: number): number {
  const safeDt = Math.max(1 / 240, Math.min(0.25, dtSec));
  const safeCutoff = Math.max(0.05, cutoffHz);
  const tau = 1 / (2 * Math.PI * safeCutoff);
  return 1 / (1 + tau / safeDt);
}

/**
 * Casiez et al. (2012) One-Euro Filter for scalar signals:
 * dead-steady at rest (low jitter), near-zero lag during fast sweeps.
 */
export class OneEuroScalarFilter {
  private prevX: number | null = null;
  private prevDx = 0;
  private params: OneEuroParams;

  constructor(params: OneEuroParams = smoothnessToFilterParams(0.45)) {
    this.params = { ...params };
  }

  public setParams(params: OneEuroParams): void {
    this.params = { ...params };
  }

  public reset(): void {
    this.prevX = null;
    this.prevDx = 0;
  }

  public filter(x: number, dtSec: number): number {
    if (this.prevX === null) {
      this.prevX = x;
      this.prevDx = 0;
      return x;
    }
    const safeDt = Math.max(1 / 240, Math.min(0.25, dtSec));
    const dx = (x - this.prevX) / safeDt;
    const aD = smoothingAlpha(this.params.dCutoff, safeDt);
    const edx = this.prevDx + aD * (dx - this.prevDx);
    const cutoff = this.params.minCutoff + this.params.beta * Math.abs(edx);
    const a = smoothingAlpha(cutoff, safeDt);
    const out = this.prevX + a * (x - this.prevX);
    this.prevX = out;
    this.prevDx = edx;
    return out;
  }
}

/**
 * Per-axis 3D One-Euro Filter with optional extra Z-depth damping
 * (suppresses monocular webcam depth jitter while keeping X/Y canvas-plane precision sharp).
 */
export class OneEuroVec3Filter {
  private fx: OneEuroScalarFilter;
  private fy: OneEuroScalarFilter;
  private fz: OneEuroScalarFilter;
  private zCutoffScale: number;

  constructor(
    params: OneEuroParams = smoothnessToFilterParams(0.45),
    zCutoffScale = 0.55
  ) {
    this.zCutoffScale = zCutoffScale;
    this.fx = new OneEuroScalarFilter(params);
    this.fy = new OneEuroScalarFilter(params);
    this.fz = new OneEuroScalarFilter({
      minCutoff: params.minCutoff * zCutoffScale,
      beta: params.beta * zCutoffScale,
      dCutoff: params.dCutoff,
    });
  }

  public setParams(params: OneEuroParams): void {
    this.fx.setParams(params);
    this.fy.setParams(params);
    this.fz.setParams({
      minCutoff: params.minCutoff * this.zCutoffScale,
      beta: params.beta * this.zCutoffScale,
      dCutoff: params.dCutoff,
    });
  }

  public reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }

  public filter(x: number, y: number, z: number, dtSec: number): [number, number, number] {
    return [
      this.fx.filter(x, dtSec),
      this.fy.filter(y, dtSec),
      this.fz.filter(z, dtSec),
    ];
  }
}

/**
 * Velocity-adaptive One-Euro Quaternion Filter using angular speed (rad/s) + slerp.
 */
export class OneEuroQuatFilter {
  private prevQ: THREE.Quaternion | null = null;
  private prevSpeed = 0;
  private params: OneEuroParams;

  constructor(params: OneEuroParams = smoothnessToFilterParams(0.45)) {
    this.params = { ...params };
  }

  public setParams(params: OneEuroParams): void {
    this.params = { ...params };
  }

  public reset(): void {
    this.prevQ = null;
    this.prevSpeed = 0;
  }

  public filter(qIn: THREE.Quaternion, dtSec: number): THREE.Quaternion {
    if (!this.prevQ) {
      this.prevQ = qIn.clone().normalize();
      this.prevSpeed = 0;
      return this.prevQ.clone();
    }
    const safeDt = Math.max(1 / 240, Math.min(0.25, dtSec));
    const target = qIn.clone().normalize();
    // Hemisphere alignment
    if (this.prevQ.dot(target) < 0) {
      target.set(-target.x, -target.y, -target.z, -target.w);
    }
    const angle = this.prevQ.angleTo(target);
    const speed = angle / safeDt;
    const aD = smoothingAlpha(this.params.dCutoff, safeDt);
    const eSpeed = this.prevSpeed + aD * (speed - this.prevSpeed);
    const cutoff = this.params.minCutoff + this.params.beta * eSpeed;
    const a = smoothingAlpha(cutoff, safeDt);

    this.prevQ.slerp(target, a).normalize();
    this.prevSpeed = eSpeed;
    return this.prevQ.clone();
  }
}
