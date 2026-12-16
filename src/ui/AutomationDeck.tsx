import React, { useEffect, useRef, useState } from 'react';
import { Eraser, Pause, Play, Repeat, SkipBack, Sparkles } from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { AutomationLaneId, AutomationMode } from '../types/scene';
import { LANE_META, evaluateLane } from '../engine/automation';

const AUTO_MODES: AutomationMode[] = ['off', 'read', 'touch', 'write'];
const DURATIONS = [5, 10, 20, 30];

function formatTimecode(sec: number, fps: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const frames = Math.floor((s - Math.floor(s)) * fps);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

function autoModeClass(current: AutomationMode, target: AutomationMode): string {
  if (current !== target) return 'hw-auto-btn';
  if (target === 'touch') return 'hw-auto-btn active-touch';
  if (target === 'write') return 'hw-auto-btn active-write';
  if (target === 'read') return 'hw-auto-btn active-read';
  return 'hw-auto-btn active-off';
}

export const AutomationDeck: React.FC = () => {
  const [selectedLane, setSelectedLane] = useState<AutomationLaneId>('rig.dollyU');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isScrubbingRef = useRef(false);

  const timeline = useDirectorStore((s) => s.timeline);
  const actors = useDirectorStore((s) => s.actors);
  const togglePlay = useDirectorStore((s) => s.togglePlay);
  const toggleLoop = useDirectorStore((s) => s.toggleLoop);
  const seek = useDirectorStore((s) => s.seek);
  const setDuration = useDirectorStore((s) => s.setDuration);
  const setGlobalAutoMode = useDirectorStore((s) => s.setGlobalAutoMode);
  const smoothAutomationLane = useDirectorStore((s) => s.smoothAutomationLane);
  const clearAutomationLane = useDirectorStore((s) => s.clearAutomationLane);

  // Draw serene hardware oscilloscope grid + cyan automation trace + amber playhead
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(100, parent.clientWidth);
    const h = Math.max(64, parent.clientHeight);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const rulerH = 22;
    const plotTop = rulerH + 6;
    const plotBottom = h - 10;
    const plotH = Math.max(16, plotBottom - plotTop);

    // Recessed oscilloscope well
    ctx.fillStyle = '#0d0f12';
    ctx.fillRect(0, 0, w, h);

    // Ruler strip
    ctx.fillStyle = '#12151a';
    ctx.fillRect(0, 0, w, rulerH);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rulerH);
    ctx.lineTo(w, rulerH);
    ctx.stroke();

    const dur = Math.max(1, timeline.durationSec);

    // Sub-second tick marks + vertical grid lines
    const subTicks = dur <= 10 ? 5 : 2;
    for (let s = 0; s <= dur; s += 1) {
      const x = (s / dur) * w;
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.beginPath();
      ctx.moveTo(x, rulerH);
      ctx.lineTo(x, h);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.beginPath();
      ctx.moveTo(x, rulerH - 6);
      ctx.lineTo(x, rulerH);
      ctx.stroke();

      if (s % (dur > 15 ? 2 : 1) === 0) {
        ctx.fillStyle = 'rgba(155,163,176,0.75)';
        ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
        const label = `${String(s).padStart(2, '0')}s`;
        const lx = s === dur ? w - 22 : x + 3;
        ctx.fillText(label, lx, 12);
      }

      if (s < dur) {
        for (let k = 1; k < subTicks; k++) {
          const sx = ((s + k / subTicks) / dur) * w;
          ctx.strokeStyle = 'rgba(255,255,255,0.09)';
          ctx.beginPath();
          ctx.moveTo(sx, rulerH - 3);
          ctx.lineTo(sx, rulerH);
          ctx.stroke();
        }
      }
    }

    // Subtle horizontal grid lines
    for (let row = 1; row <= 3; row++) {
      const y = plotTop + (row / 4) * plotH;
      ctx.strokeStyle = 'rgba(255,255,255,0.035)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Draw secondary recorded lanes dimly, and focused lane in serene cyan
    const laneIds = Object.keys(timeline.lanes) as AutomationLaneId[];
    let anyPoints = false;
    const drawLane = (id: AutomationLaneId, focused: boolean) => {
      const lane = timeline.lanes[id];
      if (lane.points.length === 0) return;
      anyPoints = true;
      const meta = LANE_META[id];
      const span = Math.max(1e-4, meta.max - meta.min);

      ctx.strokeStyle = focused ? '#7dd3fc' : 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = focused ? 2.0 : 1.1;
      ctx.beginPath();
      lane.points.forEach((pt, idx) => {
        const x = (pt.t / dur) * w;
        const norm = Math.max(0, Math.min(1, (pt.v - meta.min) / span));
        const y = plotBottom - norm * plotH;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };

    laneIds.forEach((id) => {
      if (id !== selectedLane) drawLane(id, false);
    });
    drawLane(selectedLane, true);

    if (!anyPoints) {
      const hasActorMotion = actors.some((a) => a.motionClip && a.motionClip.frames.length > 0);
      if (!hasActorMotion) {
        ctx.fillStyle = 'rgba(140, 147, 163, 0.45)';
        ctx.font = '11px Inter, -apple-system, sans-serif';
        ctx.fillText(
          'Arm TOUCH or WRITE, press Play (Space), and move the Fader or Rotary Knobs to record live curves.',
          14,
          plotTop + plotH * 0.55
        );
      }
    }

    // Actor recorded motion clip bars along bottom edge of oscilloscope
    const animatedActors = actors.filter((a) => a.motionClip && a.motionClip.frames.length > 0);
    animatedActors.forEach((actor, idx) => {
      const clip = actor.motionClip!;
      const startT = clip.frames[0].t;
      const endT = clip.frames[clip.frames.length - 1].t;
      const x0 = (Math.max(0, startT) / dur) * w;
      const x1 = (Math.min(dur, endT) / dur) * w;
      const barH = 5;
      const barY = h - 7 - idx * 7;
      if (barY < plotTop) return;

      ctx.fillStyle = actor.color || '#34d399';
      ctx.globalAlpha = 0.78;
      ctx.fillRect(x0, barY, Math.max(3, x1 - x0), barH);
      ctx.globalAlpha = 1;
    });

    // Amber playhead needle + top cap
    const px = (timeline.currentTime / dur) * w;
    ctx.strokeStyle = '#e5a93c';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();

    ctx.fillStyle = '#e5a93c';
    ctx.fillRect(px - 4, 0, 8, 9);

    // Glowing intersection dot on focused lane
    const focusLane = timeline.lanes[selectedLane];
    if (focusLane && focusLane.points.length > 0) {
      const meta = LANE_META[selectedLane];
      const val = evaluateLane(focusLane, timeline.currentTime, meta.min);
      const norm = Math.max(0, Math.min(1, (val - meta.min) / Math.max(1e-4, meta.max - meta.min)));
      const iy = plotBottom - norm * plotH;
      ctx.fillStyle = '#e5a93c';
      ctx.beginPath();
      ctx.arc(px, iy, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [timeline, selectedLane, actors]);

  const scrubAtClientX = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    seek(frac * timeline.durationSec);
  };

  return (
    <section className="daw-deck">
      <div className="daw-transport-bar">
        <div className="top-group">
          <div className="hw-transport-bank">
            <button className="hw-transport-btn" onClick={() => seek(0)} title="Return to Zero">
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

          <div className="hw-timecode">{formatTimecode(timeline.currentTime, timeline.fps)}</div>

          <div className="hw-duration-bank" title="Loop Duration">
            {DURATIONS.map((d) => (
              <button
                key={d}
                className={`hw-dur-btn ${timeline.durationSec === d ? 'active' : ''}`}
                onClick={() => setDuration(d)}
              >
                {d}s
              </button>
            ))}
          </div>
        </div>

        <div className="top-group">
          <span className="hw-auto-label">AUTOMATION</span>
          <div className="hw-auto-bank" role="group" aria-label="Automation Mode">
            {AUTO_MODES.map((m) => (
              <button
                key={m}
                className={autoModeClass(timeline.globalMode, m)}
                onClick={() => setGlobalAutoMode(m)}
              >
                {m.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="daw-timeline-body">
        <div className="daw-lane-sidebar">
          <div className="daw-lane-sidebar-top">
            <span className="daw-sidebar-label">FOCUS LANE</span>
            <select
              className="hw-lane-select"
              value={selectedLane}
              aria-label="Focus Lane"
              onChange={(e) => setSelectedLane(e.target.value as AutomationLaneId)}
            >
              {(Object.keys(LANE_META) as AutomationLaneId[]).map((id) => (
                <option key={id} value={id}>
                  {LANE_META[id].label}
                  {timeline.lanes[id].points.length > 0
                    ? ` (${timeline.lanes[id].points.length})`
                    : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="daw-lane-actions">
            <button
              className="hw-ghost-action"
              onClick={() => smoothAutomationLane(selectedLane)}
              title="Smooth focused curve"
            >
              <Sparkles size={11} /> Smooth
            </button>
            <button
              className="hw-ghost-action"
              onClick={() => clearAutomationLane(selectedLane)}
              title="Clear focused lane"
            >
              <Eraser size={11} /> Clear
            </button>
          </div>
        </div>

        <div className="daw-canvas-wrap">
          <canvas
            ref={canvasRef}
            className="daw-canvas"
            onPointerDown={(e) => {
              isScrubbingRef.current = true;
              scrubAtClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (isScrubbingRef.current) scrubAtClientX(e.clientX);
            }}
            onPointerUp={() => {
              isScrubbingRef.current = false;
            }}
            onPointerLeave={() => {
              isScrubbingRef.current = false;
            }}
          />
        </div>
      </div>
    </section>
  );
};
