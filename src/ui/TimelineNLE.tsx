import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Circle,
  Eye,
  EyeOff,
  Film,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  Scissors,
  SkipBack,
  Square,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { CameraClip } from '../types/scene';
import {
  CAMERA_CLIP_COLORS,
  resetCameraCaptureBuffer,
  smoothCameraSamples,
  takeCameraCaptureBuffer,
} from '../engine/cameraClips';
import { stageAudioEngine } from '../engine/audioEngine';

const MANUAL_DURATIONS = [5, 10, 20, 30];

function formatTimecode(sec: number, fps: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const frames = Math.floor((s - Math.floor(s)) * fps);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

interface ClipDragState {
  mode: 'move' | 'trim-left' | 'trim-right';
  clipId: string;
  startClientX: number;
  startClientY: number;
  origStartSec: number;
  origEndSec: number;
  origTrackIdx: number; // index in reversed (top-to-bottom) display order
}

export const TimelineNLE: React.FC = () => {
  const scrollWrapRef = useRef<HTMLDivElement>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const isScrubbingRef = useRef(false);
  const clipDragRef = useRef<ClipDragState | null>(null);

  const [zoom, setZoom] = useState(1);
  const [viewportWidth, setViewportWidth] = useState(720);
  const [isDragOverAudio, setIsDragOverAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const timeline = useDirectorStore((s) => s.timeline);
  const actors = useDirectorStore((s) => s.actors);
  const cameraTracks = useDirectorStore((s) => s.cameraTracks);
  const cameraClips = useDirectorStore((s) => s.cameraClips);
  const monitorMode = useDirectorStore((s) => s.monitorMode);
  const selectedClipId = useDirectorStore((s) => s.selectedClipId);
  const camRecord = useDirectorStore((s) => s.camRecord);
  const mocapPhase = useDirectorStore((s) => s.mocap.phase);
  const audio = useDirectorStore((s) => s.audio);

  const togglePlay = useDirectorStore((s) => s.togglePlay);
  const setPlaying = useDirectorStore((s) => s.setPlaying);
  const toggleLoop = useDirectorStore((s) => s.toggleLoop);
  const seek = useDirectorStore((s) => s.seek);
  const setDuration = useDirectorStore((s) => s.setDuration);
  const setMonitorMode = useDirectorStore((s) => s.setMonitorMode);
  const setSelectedClipId = useDirectorStore((s) => s.setSelectedClipId);
  const setSelected = useDirectorStore((s) => s.setSelected);
  const setCamRecordState = useDirectorStore((s) => s.setCamRecordState);
  const addCameraTrack = useDirectorStore((s) => s.addCameraTrack);
  const toggleCameraTrackMute = useDirectorStore((s) => s.toggleCameraTrackMute);
  const findNextRecordTrackId = useDirectorStore((s) => s.findNextRecordTrackId);
  const addCameraClip = useDirectorStore((s) => s.addCameraClip);
  const moveCameraClip = useDirectorStore((s) => s.moveCameraClip);
  const trimCameraClip = useDirectorStore((s) => s.trimCameraClip);
  const splitSelectedClipAtPlayhead = useDirectorStore((s) => s.splitSelectedClipAtPlayhead);
  const deleteCameraClip = useDirectorStore((s) => s.deleteCameraClip);
  const beginUndoBatch = useDirectorStore((s) => s.beginUndoBatch);
  const endUndoBatch = useDirectorStore((s) => s.endUndoBatch);
  const setAudioLoaded = useDirectorStore((s) => s.setAudioLoaded);
  const clearAudioTrack = useDirectorStore((s) => s.clearAudioTrack);
  const setAudioVolume = useDirectorStore((s) => s.setAudioVolume);
  const toggleAudioMute = useDirectorStore((s) => s.toggleAudioMute);

  const durationSec = Math.max(1, timeline.durationSec);
  const hasAudio = Boolean(audio.name && audio.peaks.length > 0);
  // Display tracks topmost first (V3, V2, V1) just like Premiere / DaVinci
  const displayTracks = [...cameraTracks].reverse();

  // Measure horizontal track area width
  useEffect(() => {
    const el = scrollWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportWidth(Math.max(240, entry.contentRect.width));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const contentWidth = Math.max(viewportWidth, Math.round(viewportWidth * zoom));
  const pxPerSec = contentWidth / durationSec;

  const clearCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const commitCameraRecording = useCallback(() => {
    clearCountdownTimer();
    setPlaying(false);
    const samples = takeCameraCaptureBuffer();
    const st = useDirectorStore.getState();
    const trackId = st.camRecord.targetTrackId ?? findNextRecordTrackId();

    if (samples.length >= 2) {
      const smoothedSamples = smoothCameraSamples(samples, 2);
      const takeIndex = st.cameraClips.length + 1;
      const startLens = Math.round(smoothedSamples[0].focalLengthMm);
      const endT = Math.min(
        st.timeline.durationSec,
        Math.max(0.25, smoothedSamples[smoothedSamples.length - 1].t)
      );
      const clip: CameraClip = {
        id: `camclip_${Date.now().toString(36)}_${takeIndex}`,
        trackId,
        label: `Take ${takeIndex} · ${startLens}mm`,
        color: CAMERA_CLIP_COLORS[(takeIndex - 1) % CAMERA_CLIP_COLORS.length],
        startSec: 0,
        endSec: Number(endT.toFixed(3)),
        sourceOffsetSec: 0,
        sourceDurationSec: Number(endT.toFixed(3)),
        fps: 60,
        samples: smoothedSamples,
      };
      addCameraClip(clip);
    }

    setCamRecordState({
      phase: 'idle',
      countdownRemaining: 0,
      targetTrackId: null,
      recordedFramesCount: 0,
    });
  }, [addCameraClip, clearCountdownTimer, findNextRecordTrackId, setCamRecordState, setPlaying]);

  const cancelCameraCountdown = useCallback(() => {
    clearCountdownTimer();
    resetCameraCaptureBuffer();
    setCamRecordState({
      phase: 'idle',
      countdownRemaining: 0,
      targetTrackId: null,
      recordedFramesCount: 0,
    });
  }, [clearCountdownTimer, setCamRecordState]);

  const startCameraRecordCountdown = useCallback(() => {
    if (mocapPhase === 'countdown' || mocapPhase === 'recording') return;
    clearCountdownTimer();
    resetCameraCaptureBuffer();

    const targetTrackId = findNextRecordTrackId();
    setMonitorMode('live');
    setPlaying(false);
    seek(0);

    let remaining = 3;
    setCamRecordState({
      phase: 'countdown',
      countdownRemaining: remaining,
      targetTrackId,
      recordedFramesCount: 0,
    });

    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        setCamRecordState({ countdownRemaining: remaining });
      } else {
        clearCountdownTimer();
        setCamRecordState({
          phase: 'recording',
          countdownRemaining: 0,
        });
        setPlaying(true);
      }
    }, 1000);
  }, [
    clearCountdownTimer,
    findNextRecordTrackId,
    mocapPhase,
    seek,
    setCamRecordState,
    setMonitorMode,
    setPlaying,
  ]);

  // Auto-stop and commit when single-pass timeline reaches end
  useEffect(() => {
    if (camRecord.phase === 'recording' && !timeline.playing) {
      commitCameraRecording();
    }
  }, [camRecord.phase, timeline.playing, commitCameraRecording]);

  // Spacebar shortcut handler during camera countdown / recording
  useEffect(() => {
    const onCancelOrStop = () => {
      const phase = useDirectorStore.getState().camRecord.phase;
      if (phase === 'countdown') cancelCameraCountdown();
      else if (phase === 'recording') commitCameraRecording();
    };
    window.addEventListener('director-stage:camrec-cancel-or-stop', onCancelOrStop);
    return () => {
      window.removeEventListener('director-stage:camrec-cancel-or-stop', onCancelOrStop);
    };
  }, [cancelCameraCountdown, commitCameraRecording]);

  // Clean up countdown timer on unmount
  useEffect(() => () => clearCountdownTimer(), [clearCountdownTimer]);

  // Draw crisp mirrored waveform on A1 canvas
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas || audio.peaks.length === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = contentWidth;
    const h = 34;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Center baseline
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const peaks = audio.peaks;
    const barW = Math.max(1.2, w / peaks.length);
    ctx.fillStyle = audio.muted ? 'rgba(148, 163, 184, 0.35)' : 'rgba(52, 211, 153, 0.72)';
    const midY = h / 2;
    const maxAmp = h * 0.44;
    for (let i = 0; i < peaks.length; i++) {
      const x = (i / peaks.length) * w;
      const amp = Math.max(1, peaks[i] * maxAmp);
      ctx.fillRect(x, midY - amp, Math.max(1, barW - 0.5), amp * 2);
    }
  }, [audio.peaks, audio.muted, contentWidth]);

  // Audio file load handler
  const handleAudioFile = useCallback(
    async (file: File) => {
      setAudioError(null);
      try {
        const decoded = await stageAudioEngine.loadFile(file);
        setAudioLoaded(decoded.name, decoded.durationSec, decoded.peaks);
        setZoom(1);
      } catch {
        setAudioError('Could not decode audio file. Try an MP3, WAV, or M4A track.');
      }
    },
    [setAudioLoaded]
  );

  // Ruler scrub helper
  const scrubAtClientX = useCallback(
    (clientX: number) => {
      const wrap = scrollWrapRef.current;
      if (!wrap) return;
      const rect = wrap.getBoundingClientRect();
      const xInContent = clientX - rect.left + wrap.scrollLeft;
      const t = Math.max(0, Math.min(durationSec, xInContent / Math.max(1, pxPerSec)));
      seek(t);
    },
    [durationSec, pxPerSec, seek]
  );

  // Global pointer handlers for scrubbing & clip dragging/trimming
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (isScrubbingRef.current) {
        scrubAtClientX(e.clientX);
        return;
      }
      const drag = clipDragRef.current;
      if (!drag) return;

      const dxPx = e.clientX - drag.startClientX;
      const dtSec = dxPx / Math.max(1, pxPerSec);

      if (drag.mode === 'move') {
        const dyPx = e.clientY - drag.startClientY;
        const rowShift = Math.round(dyPx / 28);
        const tracksDesc = [...useDirectorStore.getState().cameraTracks].reverse();
        const targetDisplayIdx = Math.max(
          0,
          Math.min(tracksDesc.length - 1, drag.origTrackIdx + rowShift)
        );
        const targetTrack = tracksDesc[targetDisplayIdx];
        if (targetTrack) {
          moveCameraClip(drag.clipId, drag.origStartSec + dtSec, targetTrack.id);
        }
      } else if (drag.mode === 'trim-left') {
        trimCameraClip(drag.clipId, drag.origStartSec + dtSec, drag.origEndSec);
      } else if (drag.mode === 'trim-right') {
        trimCameraClip(drag.clipId, drag.origStartSec, drag.origEndSec + dtSec);
      }
    };

    const onPointerUp = () => {
      isScrubbingRef.current = false;
      if (clipDragRef.current) {
        clipDragRef.current = null;
        endUndoBatch();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [endUndoBatch, moveCameraClip, pxPerSec, scrubAtClientX, trimCameraClip]);

  const startClipPointer = (
    e: React.PointerEvent,
    mode: ClipDragState['mode'],
    clip: CameraClip,
    displayTrackIdx: number
  ) => {
    e.stopPropagation();
    setSelected(null);
    setSelectedClipId(clip.id);
    beginUndoBatch();
    clipDragRef.current = {
      mode,
      clipId: clip.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origStartSec: clip.startSec,
      origEndSec: clip.endSec,
      origTrackIdx: displayTrackIdx,
    };
  };

  // Compute readable tick interval for ruler
  const tickStepSec =
    pxPerSec >= 45 ? 1 : pxPerSec >= 22 ? 2 : pxPerSec >= 10 ? 5 : 10;
  const ticks: number[] = [];
  for (let s = 0; s <= Math.floor(durationSec); s += tickStepSec) {
    ticks.push(s);
  }

  const bakedActors = actors.filter((a) => a.motionClip && a.motionClip.frames.length > 0);
  const playheadX = Math.max(0, Math.min(contentWidth, timeline.currentTime * pxPerSec));

  return (
    <section
      className={`nle-deck ${isDragOverAudio ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOverAudio(true);
      }}
      onDragLeave={() => setIsDragOverAudio(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOverAudio(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleAudioFile(file);
      }}
    >
      {/* Hidden audio file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleAudioFile(file);
          e.target.value = '';
        }}
      />

      {/* ROW 1: TRANSPORT + DIRECTOR MODE + EDIT TOOLS */}
      <div className="nle-toolbar">
        <div className="top-group">
          <div className="hw-transport-bank">
            <button
              className="hw-transport-btn"
              onClick={() => seek(0)}
              title="Return to Zero"
            >
              <SkipBack size={12} />
            </button>
            <button
              className={`hw-transport-btn ${timeline.playing ? 'playing' : ''}`}
              onClick={togglePlay}
              title="Play / Pause (Space)"
            >
              {timeline.playing ? <Pause size={12} /> : <Play size={12} />}
            </button>
            <button
              className={`hw-transport-btn ${timeline.loop ? 'on' : ''}`}
              onClick={toggleLoop}
              title="Loop Playback"
            >
              <Repeat size={12} />
            </button>
          </div>

          <div className="hw-timecode">
            {formatTimecode(timeline.currentTime, timeline.fps)}{' '}
            <span className="nle-tc-total">/ {durationSec.toFixed(1)}s</span>
          </div>

          {hasAudio ? (
            <span className="nle-audio-lock-pill" title="Timeline locked to audio track length">
              <Music size={10} /> {durationSec.toFixed(1)}s
            </span>
          ) : (
            <div className="hw-duration-bank" title="Sequence Duration">
              {MANUAL_DURATIONS.map((d) => (
                <button
                  key={d}
                  className={`hw-dur-btn ${Math.round(timeline.durationSec) === d ? 'active' : ''}`}
                  onClick={() => setDuration(d)}
                >
                  {d}s
                </button>
              ))}
            </div>
          )}
        </div>

        {/* CENTER: LIVE CAM / EDIT SEQ + RECORD CAM TAKE */}
        <div className="top-group">
          <div className="nle-mode-toggle" role="group" aria-label="Monitor Mode">
            <button
              className={`nle-mode-btn ${monitorMode === 'live' ? 'active-live' : ''}`}
              onClick={() => setMonitorMode('live')}
              title="Operate live camera and lenses freely"
            >
              <Video size={11} /> Live Cam
            </button>
            <button
              className={`nle-mode-btn ${monitorMode === 'edit' ? 'active-edit' : ''}`}
              onClick={() => setMonitorMode('edit')}
              title="Play back edited multi-cam V1/V2/V3 sequence"
            >
              <Film size={11} /> Edit Seq
            </button>
          </div>

          {camRecord.phase === 'countdown' ? (
            <button className="nle-rec-btn countdown" onClick={cancelCameraCountdown}>
              Cancel ({camRecord.countdownRemaining}s)
            </button>
          ) : camRecord.phase === 'recording' ? (
            <button
              className="nle-rec-btn recording"
              onClick={commitCameraRecording}
              title="Stop recording camera take (Space)"
            >
              <Square size={10} fill="currentColor" />
              <span>Stop ({timeline.currentTime.toFixed(1)}s)</span>
            </button>
          ) : (
            <button
              className="nle-rec-btn"
              disabled={mocapPhase === 'countdown' || mocapPhase === 'recording'}
              onClick={startCameraRecordCountdown}
              title="3-2-1 countdown & record live camera decisions from 00:00 onto the next V-track"
            >
              <Circle size={10} fill="currentColor" />
              <span>Rec Cam</span>
            </button>
          )}
        </div>

        {/* RIGHT: RAZOR SPLIT, DELETE, +TRACK, ZOOM */}
        <div className="top-group">
          <button
            className="hw-ghost-action"
            onClick={() => splitSelectedClipAtPlayhead()}
            title="Split clip at playhead"
          >
            <Scissors size={11} /> Split
          </button>
          <button
            className="hw-ghost-action"
            disabled={!selectedClipId}
            onClick={() => selectedClipId && deleteCameraClip(selectedClipId)}
            title="Delete selected camera clip"
          >
            <Trash2 size={11} />
          </button>
          <button
            className="hw-ghost-action"
            onClick={() => addCameraTrack()}
            title="Add camera track (V4, V5...)"
          >
            <Plus size={11} /> Track
          </button>
          <div className="nle-zoom-bank">
            <button
              className="hw-ghost-action"
              onClick={() => setZoom((z) => Math.max(1, Number((z / 1.5).toFixed(2))))}
              title="Zoom out timeline"
              aria-label="Zoom out"
            >
              <ZoomOut size={11} />
            </button>
            <button
              className="hw-ghost-action"
              onClick={() => setZoom((z) => Math.min(8, Number((z * 1.5).toFixed(2))))}
              title="Zoom in timeline"
              aria-label="Zoom in"
            >
              <ZoomIn size={11} />
            </button>
          </div>
        </div>
      </div>

      {audioError && <div className="nle-audio-error">{audioError}</div>}

      {/* ROW 2: STACKED MULTI-TRACK NLE BODY */}
      <div className="nle-body">
        {/* Sticky Left Track Headers */}
        <div className="nle-headers-col">
          <div className="nle-ruler-header">TRACKS</div>

          {displayTracks.map((tr) => (
            <div key={tr.id} className={`nle-track-header ${tr.muted ? 'muted' : ''}`}>
              <span className="nle-track-name">{tr.name}</span>
              <button
                className={`nle-eye-btn ${tr.muted ? 'off' : ''}`}
                onClick={() => toggleCameraTrackMute(tr.id)}
                title={tr.muted ? `Enable ${tr.name}` : `Mute ${tr.name}`}
                aria-label={tr.muted ? `Enable ${tr.name}` : `Mute ${tr.name}`}
              >
                {tr.muted ? <EyeOff size={11} /> : <Eye size={11} />}
              </button>
            </div>
          ))}

          <div className="nle-track-header nle-actors-header">
            <span className="nle-track-name muted">CAST</span>
            <span className="nle-cast-count">{bakedActors.length}</span>
          </div>

          <div className="nle-track-header nle-audio-header">
            <span className="nle-track-name audio">A1</span>
            <div className="nle-audio-header-btns">
              <button
                className={`nle-eye-btn ${audio.muted ? 'off' : ''}`}
                onClick={toggleAudioMute}
                title={audio.muted ? 'Unmute music' : 'Mute music'}
              >
                {audio.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
              </button>
              <input
                type="range"
                className="nle-vol-slider"
                min={0}
                max={1}
                step={0.05}
                value={audio.volume}
                aria-label="Audio Volume"
                onChange={(e) => setAudioVolume(Number(e.target.value))}
              />
              <button
                className="nle-eye-btn"
                onClick={() => fileInputRef.current?.click()}
                title="Load MP3 / WAV / M4A music track"
              >
                <Music size={10} />
              </button>
              {hasAudio && (
                <button
                  className="nle-eye-btn"
                  onClick={clearAudioTrack}
                  title="Remove audio track"
                >
                  <X size={10} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Scrollable Right Timeline Lanes */}
        <div ref={scrollWrapRef} className="nle-lanes-scroll">
          <div className="nle-lanes-content" style={{ width: `${contentWidth}px` }}>
            {/* Timecode Ruler */}
            <div
              className="nle-ruler"
              onPointerDown={(e) => {
                isScrubbingRef.current = true;
                scrubAtClientX(e.clientX);
              }}
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  className="nle-ruler-tick"
                  style={{ left: `${sec * pxPerSec}px` }}
                >
                  <span>{sec}s</span>
                </div>
              ))}
            </div>

            {/* Stacked V-Tracks (V3 -> V2 -> V1) */}
            {displayTracks.map((tr, displayIdx) => {
              const trackClips = cameraClips.filter((c) => c.trackId === tr.id);
              return (
                <div
                  key={tr.id}
                  className={`nle-lane ${tr.muted ? 'muted' : ''}`}
                  onPointerDown={() => setSelectedClipId(null)}
                >
                  {trackClips.map((clip) => {
                    const leftPx = clip.startSec * pxPerSec;
                    const widthPx = Math.max(18, (clip.endSec - clip.startSec) * pxPerSec);
                    const isSelected = selectedClipId === clip.id;
                    return (
                      <div
                        key={clip.id}
                        className={`nle-clip ${isSelected ? 'selected' : ''}`}
                        style={{
                          left: `${leftPx}px`,
                          width: `${widthPx}px`,
                          borderLeftColor: clip.color,
                          background: `${clip.color}26`,
                        }}
                        onPointerDown={(e) => startClipPointer(e, 'move', clip, displayIdx)}
                        title={`${clip.label} (${(clip.endSec - clip.startSec).toFixed(1)}s) — drag to move, drag edges to trim`}
                      >
                        <div
                          className="nle-clip-handle left"
                          onPointerDown={(e) => startClipPointer(e, 'trim-left', clip, displayIdx)}
                        />
                        <span className="nle-clip-label">{clip.label}</span>
                        <span className="nle-clip-dur">
                          {(clip.endSec - clip.startSec).toFixed(1)}s
                        </span>
                        <div
                          className="nle-clip-handle right"
                          onPointerDown={(e) => startClipPointer(e, 'trim-right', clip, displayIdx)}
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Baked Cast Row */}
            <div className="nle-lane nle-actors-lane">
              {bakedActors.length === 0 ? (
                <span className="nle-empty-hint">
                  Click an actor in STAGE → Webcam Mocap to bake a performance
                </span>
              ) : (
                bakedActors.map((actor) => {
                  const clip = actor.motionClip!;
                  const startT = clip.frames[0].t;
                  const endT = clip.frames[clip.frames.length - 1].t;
                  const leftPx = Math.max(0, startT * pxPerSec);
                  const widthPx = Math.max(24, (endT - startT) * pxPerSec);
                  return (
                    <div
                      key={actor.id}
                      className="nle-actor-pill"
                      style={{
                        left: `${leftPx}px`,
                        width: `${widthPx}px`,
                        borderColor: actor.color,
                        background: `${actor.color}33`,
                      }}
                    >
                      {actor.label}
                    </div>
                  );
                })
              )}
            </div>

            {/* A1 Audio Waveform Lane */}
            <div
              className="nle-lane nle-audio-lane"
              onClick={() => {
                if (!hasAudio) fileInputRef.current?.click();
              }}
            >
              {hasAudio ? (
                <>
                  <canvas
                    ref={waveformCanvasRef}
                    className="nle-waveform-canvas"
                    style={{ width: `${contentWidth}px`, height: '34px' }}
                  />
                  <span className="nle-audio-name-tag">{audio.name}</span>
                </>
              ) : (
                <div className="nle-audio-dropzone">
                  <Music size={12} />
                  <span>
                    {audio.missingRelinkName
                      ? `Re-drop "${audio.missingRelinkName}" here to restore music`
                      : 'Drop MP3 / WAV / M4A music track here, or click to browse'}
                  </span>
                </div>
              )}
            </div>

            {/* Global Playhead Needle spanning Ruler + All Tracks */}
            <div
              className="nle-playhead"
              style={{ transform: `translateX(${playheadX}px)` }}
            >
              <div className="nle-playhead-cap" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
