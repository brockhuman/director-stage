import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Eraser,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { AutomationGroup, AutomationLaneId, AutomationMode } from '../types/scene';
import { LANE_META } from '../engine/automation';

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

function modeBtnClass(current: AutomationMode, target: AutomationMode): string {
  if (current !== target) return 'btn';
  if (target === 'write') return 'btn active-red';
  if (target === 'touch') return 'btn active';
  if (target === 'read') return 'btn active-emerald';
  return 'btn subtle';
}

export const AutomationDeck: React.FC = () => {
  const [collapsed, setCollapsed] = useState(false);
  const [selectedLane, setSelectedLane] = useState<AutomationLaneId>('rig.dollyU');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isScrubbingRef = useRef(false);

  const timeline = useDirectorStore((s) => s.timeline);
  const rig = useDirectorStore((s) => s.rig);
  const togglePlay = useDirectorStore((s) => s.togglePlay);
  const toggleLoop = useDirectorStore((s) => s.toggleLoop);
  const seek = useDirectorStore((s) => s.seek);
  const setDuration = useDirectorStore((s) => s.setDuration);
  const setGlobalAutoMode = useDirectorStore((s) => s.setGlobalAutoMode);
  const setGroupAutoMode = useDirectorStore((s) => s.setGroupAutoMode);
  const setDollyProgress = useDirectorStore((s) => s.setDollyProgress);
  const addDollyPoint = useDirectorStore((s) => s.addDollyPoint);
  const toggleDollyClosed = useDirectorStore((s) => s.toggleDollyClosed);
  const updateOrbit = useDirectorStore((s) => s.updateOrbit);
  const updateCrane = useDirectorStore((s) => s.updateCrane);
  const beginGesture = useDirectorStore((s) => s.beginGesture);
  const endGesture = useDirectorStore((s) => s.endGesture);
  const smoothAutomationLane = useDirectorStore((s) => s.smoothAutomationLane);
  const clearAutomationLane = useDirectorStore((s) => s.clearAutomationLane);
  const clearAllAutomation = useDirectorStore((s) => s.clearAllAutomation);

  // Draw multi-lane DAW automation curves + playhead on HTML5 Canvas 2D
  useEffect(() => {
    if (collapsed) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(100, parent.clientWidth);
    const h = Math.max(60, parent.clientHeight);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background
    ctx.fillStyle = '#101319';
    ctx.fillRect(0, 0, w, h);

    // Time grid (1s vertical ticks)
    const dur = Math.max(1, timeline.durationSec);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(140,147,163,0.65)';
    ctx.font = '10px monospace';
    for (let s = 0; s <= dur; s += 1) {
      const x = (s / dur) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
      if (s % (dur > 15 ? 2 : 1) === 0 && s < dur) {
        ctx.fillText(`${s}s`, x + 3, 11);
      }
    }

    // Horizontal guide midline
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.stroke();

    // Draw all lanes that have recorded points
    const laneIds = Object.keys(timeline.lanes) as AutomationLaneId[];
    let anyPoints = false;
    for (const id of laneIds) {
      const lane = timeline.lanes[id];
      if (lane.points.length === 0) continue;
      anyPoints = true;
      const meta = LANE_META[id];
      const isFocus = id === selectedLane;
      const span = Math.max(1e-4, meta.max - meta.min);

      ctx.strokeStyle = meta.color;
      ctx.globalAlpha = isFocus ? 0.98 : 0.45;
      ctx.lineWidth = isFocus ? 2.2 : 1.3;
      ctx.beginPath();
      lane.points.forEach((pt, idx) => {
        const x = (pt.t / dur) * w;
        const norm = Math.max(0, Math.min(1, (pt.v - meta.min) / span));
        const y = h - 10 - norm * (h - 24);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.globalAlpha = 1.0;
    }

    if (!anyPoints) {
      ctx.fillStyle = 'rgba(140,147,163,0.55)';
      ctx.font = '11px Inter, sans-serif';
      ctx.fillText(
        'Arm TOUCH or WRITE, press Play (Space), and push the Dolly Fader or drag Camera / Rack Focus to record live passes.',
        14,
        h * 0.54
      );
    }

    // Playhead needle
    const px = (timeline.currentTime / dur) * w;
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();

    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.moveTo(px - 5, 0);
    ctx.lineTo(px + 5, 0);
    ctx.lineTo(px, 7);
    ctx.closePath();
    ctx.fill();
  }, [collapsed, timeline, selectedLane]);

  const scrubAtClientX = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    seek(frac * timeline.durationSec);
  };

  const recordedLaneIds = (Object.keys(timeline.lanes) as AutomationLaneId[]).filter(
    (id) => timeline.lanes[id].points.length > 0
  );

  return (
    <section className="daw-deck">
      <div className="daw-header">
        <div className="top-group">
          <button
            className="btn subtle"
            onClick={() => setCollapsed((c) => !c)}
            title="Collapse/Expand Automation Deck"
          >
            {collapsed ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          <button className="btn subtle" onClick={() => seek(0)} title="Return to Zero">
            <SkipBack size={12} />
          </button>
          <button
            className={`btn ${timeline.playing ? 'active' : 'primary'}`}
            onClick={togglePlay}
            title="Play / Pause (Space)"
          >
            {timeline.playing ? <Pause size={12} /> : <Play size={12} />}
            {timeline.playing ? 'Stop' : 'Play'}
          </button>
          <button
            className={`btn subtle ${timeline.loop ? 'active' : ''}`}
            onClick={toggleLoop}
            title="Loop Playback"
          >
            <Repeat size={12} />
          </button>

          <div className="timecode">{formatTimecode(timeline.currentTime, timeline.fps)}</div>

          <div className="pill-group" title="Shot Loop Duration">
            {DURATIONS.map((d) => (
              <button
                key={d}
                className={`btn ${timeline.durationSec === d ? 'active' : ''}`}
                onClick={() => setDuration(d)}
              >
                {d}s
              </button>
            ))}
          </div>
        </div>

        <div className="top-group">
          <span style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase' }}>
            Auto:
          </span>
          <div className="pill-group" role="group" aria-label="Global Automation Mode">
            {AUTO_MODES.map((m) => (
              <button
                key={m}
                className={modeBtnClass(timeline.globalMode, m)}
                onClick={() => setGlobalAutoMode(m)}
              >
                {m.toUpperCase()}
              </button>
            ))}
          </div>

          <div className="divider" />

          {(['rig', 'aim', 'lens'] as AutomationGroup[]).map((grp) => (
            <button
              key={grp}
              className={modeBtnClass(
                timeline.groupModes[grp] === 'off' ? 'off' : timeline.groupModes[grp],
                timeline.groupModes[grp]
              )}
              style={{ fontSize: 10, padding: '3px 6px' }}
              onClick={() => {
                const order: AutomationMode[] = ['off', 'read', 'touch', 'write'];
                const next = order[(order.indexOf(timeline.groupModes[grp]) + 1) % order.length];
                setGroupAutoMode(grp, next);
              }}
              title={`Click to cycle ${grp.toUpperCase()} group override (OFF = follow global)`}
            >
              {grp.toUpperCase()}:{' '}
              {timeline.groupModes[grp] === 'off' ? 'GLB' : timeline.groupModes[grp].toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {!collapsed && (
        <div className="daw-body">
          {/* Left Live Rig Fader Column */}
          <div className="daw-fader-col">
            {rig.mode === 'dolly' ? (
              <div className="slider-row">
                <label>
                  <span style={{ color: '#fde68a', fontWeight: 600 }}>DOLLY FADER</span>
                  <span>{Math.round(rig.dolly.progress * 100)}%</span>
                </label>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.002}
                  value={rig.dolly.progress}
                  onPointerDown={() => beginGesture(['rig.dollyU'])}
                  onPointerUp={() => endGesture(['rig.dollyU'])}
                  onChange={(e) => setDollyProgress(Number(e.target.value))}
                />
                <div className="row-between" style={{ marginTop: 2 }}>
                  <button
                    className="btn subtle"
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={addDollyPoint}
                  >
                    <Plus size={10} /> Add Pin ({rig.dolly.points.length})
                  </button>
                  <button
                    className={`btn subtle ${rig.dolly.closed ? 'active' : ''}`}
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={toggleDollyClosed}
                  >
                    {rig.dolly.closed ? 'Closed' : 'Open Rail'}
                  </button>
                </div>
              </div>
            ) : rig.mode === 'orbit' ? (
              <div className="slider-row">
                <label>
                  <span style={{ color: '#fde68a', fontWeight: 600 }}>ORBIT FADER</span>
                  <span>{Math.round(rig.orbit.azimuthDeg)}°</span>
                </label>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={0.5}
                  value={rig.orbit.azimuthDeg}
                  onPointerDown={() => beginGesture(['rig.orbitAzimuth'])}
                  onPointerUp={() => endGesture(['rig.orbitAzimuth'])}
                  onChange={(e) => updateOrbit({ azimuthDeg: Number(e.target.value) })}
                />
                <label style={{ marginTop: 2 }}>
                  <span>Radius</span>
                  <span>{rig.orbit.radiusFt.toFixed(1)} ft</span>
                </label>
                <input
                  type="range"
                  min={2}
                  max={18}
                  step={0.2}
                  value={rig.orbit.radiusFt}
                  onChange={(e) => updateOrbit({ radiusFt: Number(e.target.value) })}
                />
              </div>
            ) : rig.mode === 'crane' ? (
              <div className="slider-row">
                <label>
                  <span style={{ color: '#fde68a', fontWeight: 600 }}>CRANE BOOM</span>
                  <span>{Math.round(rig.crane.boomDeg)}°</span>
                </label>
                <input
                  type="range"
                  min={-15}
                  max={60}
                  step={0.5}
                  value={rig.crane.boomDeg}
                  onPointerDown={() => beginGesture(['rig.craneBoom'])}
                  onPointerUp={() => endGesture(['rig.craneBoom'])}
                  onChange={(e) => updateCrane({ boomDeg: Number(e.target.value) })}
                />
                <label style={{ marginTop: 2 }}>
                  <span>Swing</span>
                  <span>{Math.round(rig.crane.swingDeg)}°</span>
                </label>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  value={rig.crane.swingDeg}
                  onPointerDown={() => beginGesture(['rig.craneSwing'])}
                  onPointerUp={() => endGesture(['rig.craneSwing'])}
                  onChange={(e) => updateCrane({ swingDeg: Number(e.target.value) })}
                />
              </div>
            ) : (
              <div style={{ fontSize: 11, color: 'var(--muted)', lineHeight: 1.4 }}>
                <strong style={{ color: 'var(--text)' }}>Live Console Ready</strong>
                <br />
                Switch rig to <strong>Dolly Track</strong> for a live track fader, or drag the
                camera / rack focus while playing in <strong>TOUCH</strong>.
              </div>
            )}

            <div className="row-between">
              <span style={{ fontSize: 10, color: 'var(--muted)' }}>
                {recordedLaneIds.length} active lane{recordedLaneIds.length === 1 ? '' : 's'}
              </span>
              <button
                className="btn subtle"
                style={{ fontSize: 10, padding: '2px 6px' }}
                onClick={clearAllAutomation}
                title="Clear all recorded automation lanes"
              >
                <Trash2 size={10} /> Clear All
              </button>
            </div>
          </div>

          {/* Right Multi-Lane Curve Canvas */}
          <div className="daw-lanes-col">
            <div className="daw-lane-toolbar">
              <div className="top-group">
                <span style={{ color: 'var(--muted)' }}>Focus Lane:</span>
                <select
                  value={selectedLane}
                  onChange={(e) => setSelectedLane(e.target.value as AutomationLaneId)}
                  style={{
                    background: '#1a1e28',
                    border: '1px solid var(--border)',
                    borderRadius: 4,
                    padding: '2px 6px',
                  }}
                >
                  {(Object.keys(LANE_META) as AutomationLaneId[]).map((id) => (
                    <option key={id} value={id}>
                      {LANE_META[id].label} ({timeline.lanes[id].points.length} pts)
                    </option>
                  ))}
                </select>
              </div>
              <div className="top-group">
                <button
                  className="btn subtle"
                  style={{ fontSize: 10, padding: '2px 7px' }}
                  onClick={() => smoothAutomationLane(selectedLane)}
                  title="Apply Gaussian smoothing pass to focused lane"
                >
                  <Sparkles size={10} /> Smooth
                </button>
                <button
                  className="btn subtle"
                  style={{ fontSize: 10, padding: '2px 7px' }}
                  onClick={() => clearAutomationLane(selectedLane)}
                  title="Clear focused lane"
                >
                  <Eraser size={10} /> Clear Lane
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
        </div>
      )}
    </section>
  );
};
