import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Circle, Square, VideoOff } from 'lucide-react';
import type { ActorItem, ActorMotionClip, ActorPoseFrame } from '../types/scene';
import { useDirectorStore } from '../state/store';
import { WebcamMocapController } from '../engine/webcamTracker';
import { compactPoseFrame } from '../engine/actorMotion';
import { clearLiveActorPose, setLiveActorPose } from '../engine/livePoseRegistry';

interface MocapPanelProps {
  actor: ActorItem;
  onClose: () => void;
}

const TARGET_RECORD_FPS = 24;
const MIN_RECORD_DT = 1 / TARGET_RECORD_FPS - 0.004;

export const MocapPanel: React.FC<MocapPanelProps> = ({ actor, onClose }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<WebcamMocapController | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const recordBufferRef = useRef<ActorPoseFrame[]>([]);
  const lastRecordedTRef = useRef<number>(-1);
  const sawFullBodyRef = useRef<boolean>(false);
  const lastStatusRef = useRef<{
    trackingMode: 'none' | 'upper' | 'full';
    headPrecisionActive: boolean;
  }>({ trackingMode: 'none', headPrecisionActive: false });
  const [smoothness, setSmoothness] = useState(0.45);
  const [autoZero, setAutoZero] = useState(true);
  const autoZeroRef = useRef(true);
  autoZeroRef.current = autoZero;

  const mocap = useDirectorStore((s) => s.mocap);
  const timelinePlaying = useDirectorStore((s) => s.timeline.playing);
  const timelineCurrentTime = useDirectorStore((s) => s.timeline.currentTime);
  const timelineDurationSec = useDirectorStore((s) => s.timeline.durationSec);

  const setMocapState = useDirectorStore((s) => s.setMocapState);
  const stopMocap = useDirectorStore((s) => s.stopMocap);
  const setPlaying = useDirectorStore((s) => s.setPlaying);
  const seek = useDirectorStore((s) => s.seek);
  const setActorMotionClip = useDirectorStore((s) => s.setActorMotionClip);

  const clearCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const commitRecording = useCallback(() => {
    const frames = recordBufferRef.current;
    recordBufferRef.current = [];
    lastRecordedTRef.current = -1;

    setPlaying(false);

    if (frames.length >= 2) {
      const sorted = [...frames].sort((a, b) => a.t - b.t);
      const clip: ActorMotionClip = {
        fps: TARGET_RECORD_FPS,
        durationSec: sorted[sorted.length - 1].t,
        trackingMode: sawFullBodyRef.current ? 'full' : 'upper',
        frames: sorted,
      };
      setActorMotionClip(actor.id, clip);
    }

    setMocapState({
      phase: 'ready',
      countdownRemaining: 0,
      recordedFramesCount: 0,
    });
  }, [actor.id, setActorMotionClip, setMocapState, setPlaying]);

  const cancelCountdown = useCallback(() => {
    clearCountdownTimer();
    setMocapState({
      phase: 'ready',
      countdownRemaining: 0,
    });
  }, [clearCountdownTimer, setMocapState]);

  const startCountdownAndRecord = useCallback(() => {
    clearCountdownTimer();
    recordBufferRef.current = [];
    lastRecordedTRef.current = -1;
    sawFullBodyRef.current = false;

    setPlaying(false);
    seek(0);

    let remaining = 3;
    setMocapState({
      phase: 'countdown',
      countdownRemaining: remaining,
      recordedFramesCount: 0,
    });

    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        setMocapState({ countdownRemaining: remaining });
      } else {
        clearCountdownTimer();
        if (autoZeroRef.current) {
          controllerRef.current?.calibrateNeutral();
        } else {
          controllerRef.current?.clearCalibration();
        }
        setMocapState({
          phase: 'recording',
          countdownRemaining: 0,
          recordedFramesCount: 0,
        });
        setPlaying(true);
      }
    }, 1000);
  }, [clearCountdownTimer, seek, setMocapState, setPlaying]);

  // Auto-stop and commit when single-pass timeline reaches end
  useEffect(() => {
    if (mocap.phase === 'recording' && !timelinePlaying) {
      commitRecording();
    }
  }, [mocap.phase, timelinePlaying, commitRecording]);

  // Spacebar shortcut handler during countdown / recording
  useEffect(() => {
    const onCancelOrStop = () => {
      const phase = useDirectorStore.getState().mocap.phase;
      if (phase === 'countdown') {
        cancelCountdown();
      } else if (phase === 'recording') {
        commitRecording();
      }
    };
    window.addEventListener('director-stage:mocap-cancel-or-stop', onCancelOrStop);
    return () => {
      window.removeEventListener('director-stage:mocap-cancel-or-stop', onCancelOrStop);
    };
  }, [cancelCountdown, commitRecording]);

  // Start / teardown WebcamMocapController for this actor
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    lastStatusRef.current = { trackingMode: 'none', headPrecisionActive: false };
    setMocapState({
      activeActorId: actor.id,
      phase: 'loading',
      countdownRemaining: 0,
      trackingMode: 'none',
      headPrecisionActive: false,
      recordedFramesCount: 0,
      error: null,
    });

    const controller = new WebcamMocapController(video, canvas, {
      getBasePose: () => {
        const current = useDirectorStore.getState().actors.find((a) => a.id === actor.id);
        return current?.pose ?? 'standing';
      },
      getTimelineTime: () => useDirectorStore.getState().timeline.currentTime,
      onReady: () => {
        setMocapState({ phase: 'ready', error: null });
      },
      onPose: (frame, status) => {
        setLiveActorPose(actor.id, frame);

        const prev = lastStatusRef.current;
        if (
          prev.trackingMode !== status.trackingMode ||
          prev.headPrecisionActive !== status.headPrecisionActive
        ) {
          lastStatusRef.current = status;
          setMocapState({
            trackingMode: status.trackingMode,
            headPrecisionActive: status.headPrecisionActive,
          });
        }

        const st = useDirectorStore.getState();
        if (st.mocap.phase === 'recording' && st.timeline.playing) {
          const t = st.timeline.currentTime;
          if (
            recordBufferRef.current.length === 0 ||
            t - lastRecordedTRef.current >= MIN_RECORD_DT
          ) {
            lastRecordedTRef.current = t;
            if (status.trackingMode === 'full') sawFullBodyRef.current = true;
            recordBufferRef.current.push(compactPoseFrame({ ...frame, t }));
            const count = recordBufferRef.current.length;
            if (count === 1 || count % 4 === 0) {
              setMocapState({ recordedFramesCount: count });
            }
          }
        }
      },
      onNoPose: () => {
        const prev = lastStatusRef.current;
        if (prev.trackingMode !== 'none' || prev.headPrecisionActive) {
          lastStatusRef.current = { trackingMode: 'none', headPrecisionActive: false };
          setMocapState({ trackingMode: 'none', headPrecisionActive: false });
        }
      },
      onError: (message) => {
        setMocapState({
          phase: 'error',
          error: message,
          trackingMode: 'none',
          headPrecisionActive: false,
        });
      },
    });

    controllerRef.current = controller;
    controller.setSmoothness(smoothness);
    void controller.start();

    return () => {
      clearCountdownTimer();
      controller.stop();
      controllerRef.current = null;
      clearLiveActorPose(actor.id);
      const st = useDirectorStore.getState();
      if (st.mocap.phase === 'recording') {
        st.setPlaying(false);
      }
      stopMocap();
    };
  }, [actor.id, clearCountdownTimer, setMocapState, stopMocap]);

  const badgeText =
    mocap.phase === 'loading'
      ? 'LOADING MODEL...'
      : mocap.phase === 'error'
      ? 'CAMERA ERROR'
      : mocap.trackingMode === 'full'
      ? 'FULL BODY'
      : mocap.trackingMode === 'upper'
      ? 'UPPER BODY'
      : 'STEP IN FRAME';

  const badgeClass =
    mocap.phase === 'error'
      ? 'mocap-badge error'
      : mocap.trackingMode === 'full'
      ? 'mocap-badge full'
      : mocap.trackingMode === 'upper'
      ? 'mocap-badge upper'
      : 'mocap-badge idle';

  return (
    <div className="mocap-panel">
      <div className="mocap-pip-wrap">
        <video ref={videoRef} className="mocap-video" muted playsInline />
        <canvas ref={canvasRef} className="mocap-skeleton-canvas" />
        <span className={badgeClass}>{badgeText}</span>
        {mocap.phase !== 'loading' && mocap.phase !== 'error' && (
          <div className="mocap-modality-pills">
            <span className="mocap-mod-pill on">HEAVY POSE</span>
            <span className={`mocap-mod-pill ${mocap.headPrecisionActive ? 'on' : ''}`}>
              HEAD 6DOF
            </span>
          </div>
        )}
      </div>

      {mocap.error && <div className="mocap-error-msg">{mocap.error}</div>}

      <div className="slider-row mocap-smooth-row">
        <label>
          <span>Tracking Feel</span>
          <span>{smoothness < 0.35 ? 'Crisp' : smoothness > 0.7 ? 'Silky' : 'Balanced'}</span>
        </label>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={smoothness}
          onChange={(e) => {
            const v = Number(e.target.value);
            setSmoothness(v);
            controllerRef.current?.setSmoothness(v);
          }}
        />
      </div>

      <div className="mocap-autozero-row">
        <button
          className={`hw-mini-btn ${autoZero ? 'active-emerald' : ''}`}
          style={{ flex: 1, justifyContent: 'center' }}
          onClick={() => {
            const next = !autoZero;
            setAutoZero(next);
            if (!next) controllerRef.current?.clearCalibration();
          }}
          title="Automatically zeroes laptop-webcam head & posture tilt at the end of the 3-2-1 countdown"
        >
          Auto-Zero on 3-2-1: {autoZero ? 'ON' : 'OFF'}
        </button>
      </div>

      <div className="mocap-controls-row">
        {mocap.phase === 'countdown' ? (
          <button className="hw-mini-btn mocap-btn-cancel" style={{ flex: 1 }} onClick={cancelCountdown}>
            Cancel ({mocap.countdownRemaining}s)
          </button>
        ) : mocap.phase === 'recording' ? (
          <button
            className="hw-mini-btn mocap-btn-rec active"
            style={{ flex: 1 }}
            onClick={commitRecording}
            title="Stop recording and save motion take (Space)"
          >
            <Square size={10} fill="currentColor" />
            <span>
              Stop ({timelineCurrentTime.toFixed(1)}s / {timelineDurationSec}s)
            </span>
          </button>
        ) : (
          <button
            className="hw-mini-btn mocap-btn-rec"
            style={{ flex: 1 }}
            disabled={mocap.phase !== 'ready'}
            onClick={startCountdownAndRecord}
            title="Start 3-2-1 countdown and record single-pass performance"
          >
            <Circle size={10} fill="currentColor" />
            <span>Record ({timelineDurationSec}s)</span>
          </button>
        )}

        <button
          className="hw-mini-btn"
          onClick={onClose}
          title="Close webcam"
          aria-label="Close webcam"
        >
          <VideoOff size={11} />
        </button>
      </div>
    </div>
  );
};
