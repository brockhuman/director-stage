import { describe, expect, it } from 'vitest';
import {
  computeCocMm,
  focalLengthToVerticalFovDeg,
  getActorEyelineY,
  solveFramingPreset,
} from '../engine/optics';
import { createStarterSnapshot } from '../state/store';

describe('Cinema Optics Engine', () => {
  it('computes accurate vertical FOV for Full Frame and Super35 gates', () => {
    // 50mm on 24mm sensor height: 2*atan(12/50) ≈ 26.99°
    expect(focalLengthToVerticalFovDeg(50, 'full_frame')).toBeCloseTo(26.99, 1);
    // 24mm is wider than 85mm
    expect(focalLengthToVerticalFovDeg(24, 'full_frame')).toBeGreaterThan(
      focalLengthToVerticalFovDeg(85, 'full_frame')
    );
    // Super35 (18.66mm height) has narrower FOV than Full Frame at the same focal length
    expect(focalLengthToVerticalFovDeg(35, 'super35')).toBeLessThan(
      focalLengthToVerticalFovDeg(35, 'full_frame')
    );
  });

  it('computes physically monotonic Circle of Confusion (85mm T1.4 >> 24mm T8)', () => {
    const inFocus = computeCocMm(85, 1.4, 10, 10);
    expect(inFocus).toBeCloseTo(0, 5);

    const shallow85 = computeCocMm(85, 1.4, 10, 20);
    const deep24 = computeCocMm(24, 8.0, 10, 20);
    expect(shallow85).toBeGreaterThan(deep24 * 20);
  });

  it('solves framing presets accurately for standing and sitting actors including OTS', () => {
    const snap = createStarterSnapshot();
    const actorA = snap.actors[0]; // standing
    const actorB = snap.actors[1]; // sitting

    expect(getActorEyelineY(actorA)).toBeGreaterThan(getActorEyelineY(actorB));

    const cu = solveFramingPreset('CU', actorA, snap.actors, snap.optics);
    expect(cu.focalLengthMm).toBeGreaterThanOrEqual(50);
    expect(cu.aimTarget.y).toBeCloseTo(getActorEyelineY(actorA) - 0.1, 2);
    expect(cu.focusDistanceFt).toBeGreaterThan(2);

    const ots = solveFramingPreset('OTS', actorA, snap.actors, snap.optics);
    expect(ots.aimTarget.x).toBeCloseTo(actorA.position.x, 2);
    // OTS camera should be positioned behind Actor B looking back toward Actor A
    expect(ots.position.x).toBeGreaterThan(actorB.position.x);

    const low = solveFramingPreset('LOW_ANGLE', actorB, snap.actors, snap.optics);
    expect(low.position.y).toBeLessThan(2.5);

    const bird = solveFramingPreset('BIRD_EYE', actorA, snap.actors, snap.optics);
    expect(bird.position.y).toBeGreaterThan(11.5);
  });
});
