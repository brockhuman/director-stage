// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  compactCameraSample,
  createDefaultCameraTracks,
  evaluateCameraClipAtLocalTime,
  evaluateSequenceAtTime,
  smoothCameraSamples,
  splitCameraClipAtTime,
  trimCameraClip,
} from '../engine/cameraClips';
import { useDirectorStore } from '../state/store';
import type { CameraClip, CameraTakeSample } from '../types/scene';

function makeSample(t: number, focalLengthMm: number, posX = 0): CameraTakeSample {
  return {
    t,
    pos: [posX, 5.0, 8.0],
    quat: [0, 0, 0, 1],
    aim: [0, 4.0, 0],
    focalLengthMm,
    focusDistanceFt: 8.5,
    tStop: 2.0,
    sensor: 'full_frame',
    aspectRatio: '2.39:1',
  };
}

function makeClip(
  id: string,
  trackId: string,
  startSec: number,
  endSec: number,
  focalLengthMm: number
): CameraClip {
  const dur = endSec - startSec;
  return {
    id,
    trackId,
    label: `Take ${id}`,
    color: '#38bdf8',
    startSec,
    endSec,
    sourceOffsetSec: 0,
    sourceDurationSec: dur,
    fps: 24,
    samples: [
      makeSample(0, focalLengthMm, 0),
      makeSample(dur / 2, focalLengthMm, 2),
      makeSample(dur, focalLengthMm, 4),
    ],
  };
}

describe('Premiere-Style Multi-Track Camera NLE & Audio Track', () => {
  beforeEach(() => {
    useDirectorStore.getState().resetStudio();
  });

  it('evaluates stacked V1/V2/V3 tracks with topmost unmuted clip winning and track mute fallback', () => {
    const tracks = createDefaultCameraTracks(); // V1, V2, V3
    const c1 = makeClip('c1', 'v1', 0, 10, 35);
    const c2 = makeClip('c2', 'v2', 3, 7, 85);

    // At t=1s only V1 covers -> 35mm
    const hit1 = evaluateSequenceAtTime(tracks, [c1, c2], 1.0);
    expect(hit1?.clip.id).toBe('c1');
    expect(hit1?.sample.focalLengthMm).toBeCloseTo(35, 3);

    // At t=5s V2 is above V1 -> 85mm wins
    const hit2 = evaluateSequenceAtTime(tracks, [c1, c2], 5.0);
    expect(hit2?.clip.id).toBe('c2');
    expect(hit2?.track.name).toBe('V2');
    expect(hit2?.sample.focalLengthMm).toBeCloseTo(85, 3);

    // Mute V2 -> falls back cleanly to V1 (35mm)
    const mutedTracks = tracks.map((tr) => (tr.id === 'v2' ? { ...tr, muted: true } : tr));
    const hitMuted = evaluateSequenceAtTime(mutedTracks, [c1, c2], 5.0);
    expect(hitMuted?.clip.id).toBe('c1');
    expect(hitMuted?.sample.focalLengthMm).toBeCloseTo(35, 3);
  });

  it('preserves exact sourceOffsetSec sync on left-edge trim and seamless split continuity', () => {
    const c = makeClip('c1', 'v1', 0, 10, 50);

    // Trim left edge from 0s to 3s -> sourceOffsetSec advances by +3s
    const trimmed = trimCameraClip(c, 3, 10, 10);
    expect(trimmed.startSec).toBeCloseTo(3, 3);
    expect(trimmed.sourceOffsetSec).toBeCloseTo(3, 3);

    // Split at t=6s -> left [3..6] and right [6..10] with sourceOffsetSec=6
    const split = splitCameraClipAtTime(trimmed, 6, 'c1_r');
    expect(split).not.toBeNull();
    const [left, right] = split!;
    expect(left.endSec).toBeCloseTo(6, 3);
    expect(right.startSec).toBeCloseTo(6, 3);
    expect(right.sourceOffsetSec).toBeCloseTo(6, 3);

    // Position at t=6s from right clip matches source t=6s seamlessly
    const tracks = createDefaultCameraTracks();
    const hit = evaluateSequenceAtTime(tracks, [left, right], 6.0);
    expect(hit?.clip.id).toBe('c1_r');
    expect(hit?.sample.pos[0]).toBeCloseTo(2.4, 2); // 6/10 * 4 = 2.4
  });

  it('locks timeline duration to loaded audio track and enforces single-pass camera record auto-stop', () => {
    const store = useDirectorStore.getState();
    store.setAudioLoaded('violins.mp3', 42.5, [0.2, 0.8, 0.5, 0.9]);

    let st = useDirectorStore.getState();
    expect(st.timeline.durationSec).toBeCloseTo(42.5, 2);
    expect(st.audio.name).toBe('violins.mp3');
    expect(st.audioMeta?.durationSec).toBeCloseTo(42.5, 2);

    // Single-pass camera record auto-stops at 42.5s even when loop is enabled
    st.setCamRecordState({ phase: 'recording', targetTrackId: 'v1' });
    st.setPlaying(true);
    st.advanceTimeline(50);

    st = useDirectorStore.getState();
    expect(st.timeline.playing).toBe(false);
    expect(st.timeline.currentTime).toBeCloseTo(42.5, 2);
  });

  it('persists cameraTracks, cameraClips, and monitorMode across undo/redo and .director.json round-trip', () => {
    const store = useDirectorStore.getState();
    const clip = makeClip('take1', 'v1', 0, 8, 85);
    store.addCameraClip(clip);

    let st = useDirectorStore.getState();
    expect(st.monitorMode).toBe('edit');
    expect(st.cameraClips).toHaveLength(1);

    const json = st.exportProjectJson();
    st.undo();
    expect(useDirectorStore.getState().cameraClips).toHaveLength(0);

    useDirectorStore.getState().redo();
    expect(useDirectorStore.getState().cameraClips).toHaveLength(1);

    useDirectorStore.getState().resetStudio();
    expect(useDirectorStore.getState().cameraClips).toHaveLength(0);

    const ok = useDirectorStore.getState().importProjectJson(json);
    expect(ok).toBe(true);
    expect(useDirectorStore.getState().cameraClips).toHaveLength(1);
    expect(useDirectorStore.getState().cameraClips[0].label).toBe('Take take1');
    expect(useDirectorStore.getState().monitorMode).toBe('edit');
  });

  it('preserves high-precision unit quaternions (<0.005 deg) and smooths positional jitter without blurring prime-lens jumps', () => {
    const qOrig = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.123456, -0.456789, 0.032109));
    const compacted = compactCameraSample({
      ...makeSample(0.5, 85, 1.23456),
      quat: [qOrig.x, qOrig.y, qOrig.z, qOrig.w],
    });
    const qComp = new THREE.Quaternion(...compacted.quat);
    expect(qComp.length()).toBeCloseTo(1, 5);
    qComp.normalize();
    const angleDeg = (qOrig.angleTo(qComp) * 180) / Math.PI;
    expect(angleDeg).toBeLessThan(0.001);

    // Build jittery samples with a crisp 35mm -> 85mm prime swap at index 3
    const raw: CameraTakeSample[] = [
      makeSample(0.0, 35, 0.0),
      makeSample(0.1, 35, 0.4),
      makeSample(0.2, 35, 0.15), // jitter dip
      makeSample(0.3, 85, 0.9),  // prime swap 35 -> 85
      makeSample(0.4, 85, 1.2),
    ];
    const smoothed = smoothCameraSamples(raw, 2);

    // Endpoints preserved exactly
    expect(smoothed[0].pos[0]).toBeCloseTo(0.0, 5);
    expect(smoothed[4].pos[0]).toBeCloseTo(1.2, 5);
    // Jitter dip pulled smoothly upward toward trajectory
    expect(smoothed[2].pos[0]).toBeGreaterThan(0.25);
    // Crisp prime-lens jump preserved (not blurred into an intermediate focal length)
    expect(smoothed[2].focalLengthMm).toBe(35);
    expect(smoothed[3].focalLengthMm).toBe(85);

    // Evaluated quaternion stays unit-normalized
    const clip: CameraClip = {
      id: 'smooth_test',
      trackId: 'v1',
      label: 'Smooth',
      color: '#38bdf8',
      startSec: 0,
      endSec: 0.4,
      sourceOffsetSec: 0,
      sourceDurationSec: 0.4,
      fps: 60,
      samples: smoothed,
    };
    const mid = evaluateCameraClipAtLocalTime(clip, 0.25);
    expect(mid).not.toBeNull();
    const qMid = new THREE.Quaternion(...mid!.quat);
    expect(qMid.length()).toBeCloseTo(1, 5);
  });
});
