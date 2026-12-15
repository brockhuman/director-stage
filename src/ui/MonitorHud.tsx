import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Eye, Grid3x3, Target } from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { AspectRatioPreset } from '../types/scene';
import { ASPECT_RATIOS, PRIME_FOCAL_LENGTHS, SENSOR_GATES } from '../engine/optics';

interface MonitorHudProps {
  splitRatio: number;
}

const ASPECT_PRESETS: AspectRatioPreset[] = ['2.39:1', '1.85:1', '16:9', '4:3'];

export const MonitorHud: React.FC<MonitorHudProps> = ({ splitRatio }) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ w: 600, h: 500 });

  const optics = useDirectorStore((s) => s.optics);
  const rig = useDirectorStore((s) => s.rig);
  const timeline = useDirectorStore((s) => s.timeline);
  const clickToFocusMode = useDirectorStore((s) => s.clickToFocusMode);

  const setSensor = useDirectorStore((s) => s.setSensor);
  const setFocalLengthMm = useDirectorStore((s) => s.setFocalLengthMm);
  const setTStop = useDirectorStore((s) => s.setTStop);
  const setFocusDistanceFt = useDirectorStore((s) => s.setFocusDistanceFt);
  const setAspectRatio = useDirectorStore((s) => s.setAspectRatio);
  const updateOptics = useDirectorStore((s) => s.updateOptics);
  const updateRigPosition = useDirectorStore((s) => s.updateRigPosition);
  const setRollDeg = useDirectorStore((s) => s.setRollDeg);
  const setClickToFocusMode = useDirectorStore((s) => s.setClickToFocusMode);
  const beginGesture = useDirectorStore((s) => s.beginGesture);
  const endGesture = useDirectorStore((s) => s.endGesture);

  useEffect(() => {
    const el = overlayRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setBoxSize({
          w: entry.contentRect.width,
          h: entry.contentRect.height,
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compute exact letterbox / pillarbox matte rect
  const targetAspect = ASPECT_RATIOS[optics.aspectRatio];
  const paneAspect = boxSize.w / Math.max(1, boxSize.h);
  let frameX = 0;
  let frameY = 0;
  let frameW = boxSize.w;
  let frameH = boxSize.h;

  if (paneAspect < targetAspect) {
    frameH = boxSize.w / targetAspect;
    frameY = (boxSize.h - frameH) / 2;
  } else {
    frameW = boxSize.h * targetAspect;
    frameX = (boxSize.w - frameW) / 2;
  }

  const modeColor =
    timeline.globalMode === 'write'
      ? '#ef4444'
      : timeline.globalMode === 'touch'
      ? '#f59e0b'
      : timeline.globalMode === 'read'
      ? '#34d399'
      : '#64748b';

  return (
    <div
      ref={overlayRef}
      className="monitor-overlay"
      style={{ left: `${splitRatio * 100}%` }}
    >
      {/* Aspect Ratio Matte Bars */}
      {frameY > 1 && (
        <>
          <div className="matte-bar" style={{ left: 0, right: 0, top: 0, height: frameY }} />
          <div className="matte-bar" style={{ left: 0, right: 0, bottom: 0, height: frameY }} />
        </>
      )}
      {frameX > 1 && (
        <>
          <div className="matte-bar" style={{ top: 0, bottom: 0, left: 0, width: frameX }} />
          <div className="matte-bar" style={{ top: 0, bottom: 0, right: 0, width: frameX }} />
        </>
      )}

      {/* Frameline Box + Guides */}
      <div
        className="frameline-box"
        style={{ left: frameX, top: frameY, width: frameW, height: frameH }}
      >
        {optics.showRuleOfThirds && <div className="thirds-grid" />}
        {optics.showCrosshair && <div className="crosshair" />}
      </div>

      {/* Top Optical Telemetry Bar */}
      <div className="monitor-telemetry">
        <div className="telemetry-pills">
          <span className="rec-dot" style={{ background: modeColor }} />
          <span>CAM A</span>
          <span>•</span>
          <span className="telemetry-val">{Math.round(optics.focalLengthMm)}mm</span>
          <span>•</span>
          <span className="telemetry-val">T{optics.tStop.toFixed(1)}</span>
          <span>•</span>
          <span className="telemetry-val">{optics.focusDistanceFt.toFixed(1)} ft</span>
          <span>•</span>
          <span>{SENSOR_GATES[optics.sensor].shortLabel}</span>
          <span>•</span>
          <span>{optics.aspectRatio}</span>
          <span>•</span>
          <span>{timeline.fps}fps</span>
        </div>

        <div className="pill-group" style={{ background: 'rgba(10,12,16,0.82)' }}>
          <button
            className={`btn ${clickToFocusMode ? 'active-emerald' : ''}`}
            onClick={() => setClickToFocusMode(!clickToFocusMode)}
            title="Click anywhere in the monitor to rack focus to that surface"
          >
            <Target size={11} /> Click Focus
          </button>
          <button
            className={`btn ${optics.focusPeaking ? 'active-cyan' : ''}`}
            onClick={() => updateOptics({ focusPeaking: !optics.focusPeaking })}
            title="Toggle Cinema Focus Peaking overlay"
          >
            <Eye size={11} /> Peaking
          </button>
          <button
            className={`btn ${optics.showRuleOfThirds ? 'active' : ''}`}
            onClick={() => updateOptics({ showRuleOfThirds: !optics.showRuleOfThirds })}
            title="Rule of Thirds"
          >
            <Grid3x3 size={11} />
          </button>
          <button
            className={`btn ${optics.showCrosshair ? 'active' : ''}`}
            onClick={() => updateOptics({ showCrosshair: !optics.showCrosshair })}
            title="Center Crosshair"
          >
            <Crosshair size={11} />
          </button>
        </div>
      </div>

      {/* Bottom Compact Optics Strip */}
      <div className="optics-strip">
        <div className="optics-row" style={{ justifyContent: 'space-between' }}>
          <div className="pill-group" role="group" aria-label="Prime Lenses">
            {PRIME_FOCAL_LENGTHS.map((mm) => (
              <button
                key={mm}
                className={`btn ${Math.round(optics.focalLengthMm) === mm ? 'active' : ''}`}
                onClick={() => {
                  beginGesture(['lens.focalLengthMm']);
                  setFocalLengthMm(mm);
                  setTimeout(() => endGesture(['lens.focalLengthMm']), 60);
                }}
              >
                {mm}mm
              </button>
            ))}
          </div>

          <div className="top-group">
            <div className="pill-group" role="group" aria-label="Sensor Gate">
              <button
                className={`btn ${optics.sensor === 'full_frame' ? 'active' : ''}`}
                onClick={() => setSensor('full_frame')}
              >
                FF
              </button>
              <button
                className={`btn ${optics.sensor === 'super35' ? 'active' : ''}`}
                onClick={() => setSensor('super35')}
              >
                S35
              </button>
            </div>

            <div className="pill-group" role="group" aria-label="Aspect Matte">
              {ASPECT_PRESETS.map((ar) => (
                <button
                  key={ar}
                  className={`btn ${optics.aspectRatio === ar ? 'active' : ''}`}
                  onClick={() => setAspectRatio(ar)}
                >
                  {ar}
                </button>
              ))}
            </div>

            <button
              className={`btn subtle ${optics.dofEnabled ? 'active-emerald' : ''}`}
              onClick={() => updateOptics({ dofEnabled: !optics.dofEnabled })}
              title="Toggle Physical Circle-of-Confusion Depth of Field"
            >
              DoF {optics.dofEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        <div className="optics-row">
          <div className="optics-slider">
            <label>
              <span>Zoom</span>
              <span>{Math.round(optics.focalLengthMm)} mm</span>
            </label>
            <input
              type="range"
              min={14}
              max={200}
              step={1}
              value={optics.focalLengthMm}
              onPointerDown={() => beginGesture(['lens.focalLengthMm'])}
              onPointerUp={() => endGesture(['lens.focalLengthMm'])}
              onChange={(e) => setFocalLengthMm(Number(e.target.value))}
            />
          </div>

          <div className="optics-slider">
            <label>
              <span>
                Rack Focus{' '}
                <button
                  style={{
                    background: 'none',
                    border: 'none',
                    color: optics.autoFocusAim ? '#34d399' : '#8c93a3',
                    cursor: 'pointer',
                    fontSize: 9,
                    textDecoration: 'underline',
                  }}
                  onClick={() => updateOptics({ autoFocusAim: !optics.autoFocusAim })}
                >
                  {optics.autoFocusAim ? '(AF-Aim)' : '(Manual)'}
                </button>
              </span>
              <span>{optics.focusDistanceFt.toFixed(1)} ft</span>
            </label>
            <input
              type="range"
              min={1.5}
              max={38}
              step={0.1}
              value={optics.focusDistanceFt}
              onPointerDown={() => beginGesture(['lens.focusDistanceFt'])}
              onPointerUp={() => endGesture(['lens.focusDistanceFt'])}
              onChange={(e) => setFocusDistanceFt(Number(e.target.value))}
            />
          </div>

          <div className="optics-slider" style={{ maxWidth: 112 }}>
            <label>
              <span>Aperture</span>
              <span>T{optics.tStop.toFixed(1)}</span>
            </label>
            <input
              type="range"
              min={1.4}
              max={16}
              step={0.1}
              value={optics.tStop}
              onPointerDown={() => beginGesture(['lens.tStop'])}
              onPointerUp={() => endGesture(['lens.tStop'])}
              onChange={(e) => setTStop(Number(e.target.value))}
            />
          </div>

          <div className="optics-slider" style={{ maxWidth: 108 }}>
            <label>
              <span>Pedestal</span>
              <span>{rig.position.y.toFixed(1)} ft</span>
            </label>
            <input
              type="range"
              min={0.8}
              max={13.0}
              step={0.1}
              value={rig.position.y}
              onPointerDown={() => beginGesture(['rig.height'])}
              onPointerUp={() => endGesture(['rig.height'])}
              onChange={(e) =>
                updateRigPosition({ ...rig.position, y: Number(e.target.value) })
              }
            />
          </div>

          <div className="optics-slider" style={{ maxWidth: 98 }}>
            <label>
              <span>Roll</span>
              <span>{Math.round(rig.rollDeg)}°</span>
            </label>
            <input
              type="range"
              min={-35}
              max={35}
              step={0.5}
              value={rig.rollDeg}
              onPointerDown={() => beginGesture(['rig.roll'])}
              onPointerUp={() => endGesture(['rig.roll'])}
              onChange={(e) => setRollDeg(Number(e.target.value))}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
