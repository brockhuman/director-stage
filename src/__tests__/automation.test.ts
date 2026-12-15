import { describe, expect, it } from 'vitest';
import {
  applyTouchReleaseBlend,
  createEmptyLanes,
  evaluateLane,
  recordLaneSample,
  sampleCameraTimeline,
  smoothLane,
  trimLane,
} from '../engine/automation';
import { createStarterSnapshot } from '../state/store';

describe('DAW Automation Engine', () => {
  it('interpolates READ lane accurately and clamps endpoints', () => {
    const lanes = createEmptyLanes();
    const lane = {
      ...lanes['rig.dollyU'],
      points: [
        { t: 1, v: 0.2 },
        { t: 3, v: 0.8 },
      ],
    };
    expect(evaluateLane(lane, 0, 0.5)).toBeCloseTo(0.2, 4);
    expect(evaluateLane(lane, 2, 0.5)).toBeCloseTo(0.5, 4);
    expect(evaluateLane(lane, 5, 0.5)).toBeCloseTo(0.8, 4);
  });

  it('overwrites existing points on WRITE pass including loop wrap-around', () => {
    const lanes = createEmptyLanes();
    let lane = {
      ...lanes['rig.dollyU'],
      points: [
        { t: 0, v: 0.1 },
        { t: 2, v: 0.2 },
        { t: 4, v: 0.3 },
        { t: 8, v: 0.8 },
      ],
    };
    // Overwrite (1.0, 4.5]
    lane = recordLaneSample(lane, 4.5, 0.9, 1.0, 10);
    expect(lane.points.find((p) => p.t === 2)).toBeUndefined();
    expect(lane.points.find((p) => p.t === 4)).toBeUndefined();
    expect(evaluateLane(lane, 4.5, 0)).toBeCloseTo(0.9, 4);

    // Loop wrap overwrite from prevT=7.5 to t=0.5 (should clear t=8 and t=0)
    lane = recordLaneSample(lane, 0.5, 0.05, 7.5, 10);
    expect(lane.points.find((p) => p.t === 8)).toBeUndefined();
    expect(lane.points.find((p) => p.t === 0)).toBeUndefined();
  });

  it('blends smoothly after TOUCH release and reduces jitter via Gaussian smoothLane', () => {
    const lanes = createEmptyLanes();
    const lane = {
      ...lanes['lens.focusDistanceFt'],
      points: [
        { t: 0, v: 10 },
        { t: 1, v: 12 },
        { t: 1.09, v: 20 },
        { t: 2, v: 20 },
      ],
    };
    const blended = applyTouchReleaseBlend(lane, 1.0, 12, 0.18);
    // Point at 1.09 is halfway through 0.18s blend: should be ~16 instead of abrupt 20
    const midPt = blended.points.find((p) => Math.abs(p.t - 1.09) < 0.001)!;
    expect(midPt.v).toBeCloseTo(16, 1);

    const noisy = {
      ...lanes['rig.dollyU'],
      points: [
        { t: 0, v: 0 },
        { t: 1, v: 0.9 },
        { t: 2, v: 0.1 },
        { t: 3, v: 0.9 },
        { t: 4, v: 1.0 },
      ],
    };
    const smoothed = smoothLane(noisy, 2);
    expect(smoothed.points[0].v).toBe(0);
    expect(smoothed.points[4].v).toBe(1.0);
    expect(Math.abs(smoothed.points[2].v - 0.5)).toBeLessThan(0.25);

    const trimmed = trimLane(smoothed, 1, 3);
    expect(trimmed.points[0].t).toBe(1);
    expect(trimmed.points[trimmed.points.length - 1].t).toBe(3);
  });

  it('samples 24fps camera timeline deterministically with animated dolly & rack focus', () => {
    const snap = createStarterSnapshot();
    snap.rig.mode = 'dolly';
    snap.timeline.durationSec = 2;
    snap.timeline.fps = 24;
    snap.timeline.globalMode = 'read';
    snap.timeline.lanes['rig.dollyU'].points = [
      { t: 0, v: 0 },
      { t: 2, v: 1 },
    ];
    snap.timeline.lanes['lens.focusDistanceFt'].points = [
      { t: 0, v: 6 },
      { t: 2, v: 18 },
    ];

    const samples = sampleCameraTimeline(snap, 24);
    expect(samples).toHaveLength(49); // 0..48 inclusive
    expect(samples[0].focusDistanceFt).toBeCloseTo(6, 2);
    expect(samples[24].focusDistanceFt).toBeCloseTo(12, 2);
    expect(samples[48].focusDistanceFt).toBeCloseTo(18, 2);
    expect(samples[0].position.distanceTo(samples[48].position)).toBeGreaterThan(10);
  });
});
