import React, { useEffect, useState } from 'react';
import {
  Box,
  Copy,
  Eraser,
  LampFloor,
  Lock,
  Sparkles,
  Sun,
  Trash2,
  Unlock,
  Video,
  X,
} from 'lucide-react';
import { useDirectorStore } from '../state/store';
import { CHARACTER_SWATCHES } from '../engine/props';
import { MocapPanel } from './MocapPanel';

export const SelectionInspectorCard: React.FC = () => {
  const selected = useDirectorStore((s) => s.selected);
  const actors = useDirectorStore((s) => s.actors);
  const props = useDirectorStore((s) => s.props);
  const lights = useDirectorStore((s) => s.lights);
  const lockedActorId = useDirectorStore((s) => s.rig.lockedActorId);

  const setSelected = useDirectorStore((s) => s.setSelected);
  const updateActor = useDirectorStore((s) => s.updateActor);
  const toggleActorPose = useDirectorStore((s) => s.toggleActorPose);
  const deleteActor = useDirectorStore((s) => s.deleteActor);
  const lockCameraToActor = useDirectorStore((s) => s.lockCameraToActor);
  const updateProp = useDirectorStore((s) => s.updateProp);
  const deleteProp = useDirectorStore((s) => s.deleteProp);
  const updateLight = useDirectorStore((s) => s.updateLight);
  const deleteLight = useDirectorStore((s) => s.deleteLight);
  const duplicateSelected = useDirectorStore((s) => s.duplicateSelected);
  const smoothActorMotion = useDirectorStore((s) => s.smoothActorMotion);
  const clearActorMotion = useDirectorStore((s) => s.clearActorMotion);

  const [mocapActorId, setMocapActorId] = useState<string | null>(null);

  const actor =
    selected?.kind === 'actor' ? actors.find((a) => a.id === selected.id) ?? null : null;
  const prop =
    selected?.kind === 'prop' ? props.find((p) => p.id === selected.id) ?? null : null;
  const light =
    selected?.kind === 'light' ? lights.find((l) => l.id === selected.id) ?? null : null;

  const isVisible = Boolean(actor || prop || light);
  const mocapOpen = Boolean(actor && mocapActorId === actor.id);

  // Close mocap automatically if selection changes away from the active actor
  useEffect(() => {
    if (mocapActorId && (!actor || actor.id !== mocapActorId)) {
      setMocapActorId(null);
    }
  }, [actor, mocapActorId]);

  useEffect(() => {
    if (!isVisible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMocapActorId(null);
        setSelected(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isVisible, setSelected]);

  if (!isVisible) return null;

  return (
    <div
      className={`selection-inspector-card ${mocapOpen ? 'mocap-expanded' : ''}`}
      role="region"
      aria-label="Selected Object Inspector"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {/* CHARACTER INSPECTOR */}
      {actor && (
        <>
          <div className="inspector-card-header">
            <div className="top-group" style={{ flex: 1, minWidth: 0 }}>
              <span className="swatch-dot" style={{ background: actor.color }} />
              <input
                className="inline-name-input"
                value={actor.label}
                aria-label="Selected character name"
                onChange={(e) => updateActor(actor.id, { label: e.target.value })}
              />
            </div>
            <div className="top-group">
              <button
                className={`hw-mini-btn ${lockedActorId === actor.id ? 'active-emerald' : ''}`}
                onClick={() => lockCameraToActor(actor.id)}
                title="Lock camera aim onto character"
              >
                {lockedActorId === actor.id ? <Lock size={11} /> : <Unlock size={11} />}
              </button>
              <button className="hw-mini-btn" onClick={duplicateSelected} title="Duplicate">
                <Copy size={11} />
              </button>
              <button
                className="hw-mini-btn"
                onClick={() => deleteActor(actor.id)}
                title="Delete character"
              >
                <Trash2 size={11} />
              </button>
              <button
                className="hw-mini-btn"
                onClick={() => setSelected(null)}
                title="Dismiss (Esc)"
                aria-label="Close inspector"
              >
                <X size={11} />
              </button>
            </div>
          </div>

          <div className="inspector-pose-row">
            <button
              className={`hw-mini-btn ${actor.pose === 'standing' ? 'active-ivory' : ''}`}
              style={{ flex: 1 }}
              onClick={() => {
                if (actor.pose !== 'standing') toggleActorPose(actor.id);
              }}
            >
              Standing
            </button>
            <button
              className={`hw-mini-btn ${actor.pose === 'sitting' ? 'active-ivory' : ''}`}
              style={{ flex: 1 }}
              onClick={() => {
                if (actor.pose !== 'sitting') toggleActorPose(actor.id);
              }}
            >
              Sitting
            </button>
          </div>

          <div className="inspector-pose-row" aria-label="Hand Prop">
            <button
              className={`hw-mini-btn ${(actor.handProp ?? 'none') === 'none' ? 'active-ivory' : ''}`}
              style={{ flex: 1 }}
              onClick={() => updateActor(actor.id, { handProp: 'none' })}
            >
              Empty
            </button>
            <button
              className={`hw-mini-btn ${actor.handProp === 'paintbrush_right' ? 'active-ivory' : ''}`}
              style={{ flex: 1 }}
              onClick={() => updateActor(actor.id, { handProp: 'paintbrush_right' })}
              title="Attach paintbrush to actor's right hand"
            >
              Brush R
            </button>
            <button
              className={`hw-mini-btn ${actor.handProp === 'paintbrush_left' ? 'active-ivory' : ''}`}
              style={{ flex: 1 }}
              onClick={() => updateActor(actor.id, { handProp: 'paintbrush_left' })}
              title="Attach paintbrush to actor's left hand"
            >
              Brush L
            </button>
          </div>

          <div className="slider-row">
            <label>
              <span>Rotate / Facing</span>
              <span>{Math.round((actor.rotationY * 180) / Math.PI)}°</span>
            </label>
            <input
              type="range"
              min={-Math.PI}
              max={Math.PI}
              step={0.05}
              value={actor.rotationY}
              onChange={(e) =>
                updateActor(actor.id, { rotationY: Number(e.target.value) })
              }
            />
          </div>

          <div className="swatch-row">
            {CHARACTER_SWATCHES.map((hex) => (
              <button
                key={hex}
                className={`swatch-btn ${
                  actor.color.toLowerCase() === hex.toLowerCase() ? 'active' : ''
                }`}
                style={{ background: hex }}
                onClick={() => updateActor(actor.id, { color: hex })}
                aria-label={`Tint ${hex}`}
              />
            ))}
            <label className="swatch-custom" title="Custom color tint">
              <input
                type="color"
                value={actor.color}
                onChange={(e) => updateActor(actor.id, { color: e.target.value })}
              />
              <span>+</span>
            </label>
          </div>

          <div className="mocap-section">
            {actor.motionClip && actor.motionClip.frames.length > 0 && (
              <div className="mocap-clip-row">
                <span className="mocap-clip-meta">
                  Motion {actor.motionClip.durationSec.toFixed(1)}s ·{' '}
                  {actor.motionClip.frames.length}f
                </span>
                <div className="top-group">
                  <button
                    className="hw-mini-btn"
                    onClick={() => smoothActorMotion(actor.id)}
                    title="Smooth recorded body motion"
                  >
                    <Sparkles size={10} />
                  </button>
                  <button
                    className="hw-mini-btn"
                    onClick={() => clearActorMotion(actor.id)}
                    title="Clear recorded body motion"
                  >
                    <Eraser size={10} />
                  </button>
                </div>
              </div>
            )}

            {mocapOpen ? (
              <MocapPanel actor={actor} onClose={() => setMocapActorId(null)} />
            ) : (
              <button
                className="hw-mini-btn mocap-open-btn"
                onClick={() => setMocapActorId(actor.id)}
                title="Turn on webcam to puppeteer and record body movements for this actor"
              >
                <Video size={11} />
                <span>{actor.motionClip ? 'Re-record Webcam Mocap' : 'Webcam Mocap'}</span>
              </button>
            )}
          </div>
        </>
      )}

      {/* PROP INSPECTOR */}
      {prop && (
        <>
          <div className="inspector-card-header">
            <div className="top-group" style={{ flex: 1, minWidth: 0 }}>
              <Box size={12} className="bezel-icon" />
              <span className="roster-label">{prop.label}</span>
            </div>
            <div className="top-group">
              <button className="hw-mini-btn" onClick={duplicateSelected} title="Duplicate">
                <Copy size={11} />
              </button>
              <button
                className="hw-mini-btn"
                onClick={() => deleteProp(prop.id)}
                title="Delete prop"
              >
                <Trash2 size={11} />
              </button>
              <button
                className="hw-mini-btn"
                onClick={() => setSelected(null)}
                title="Dismiss (Esc)"
                aria-label="Close inspector"
              >
                <X size={11} />
              </button>
            </div>
          </div>

          <div className="slider-row">
            <label>
              <span>Rotate</span>
              <span>{Math.round((prop.rotationY * 180) / Math.PI)}°</span>
            </label>
            <input
              type="range"
              min={-Math.PI}
              max={Math.PI}
              step={0.05}
              value={prop.rotationY}
              onChange={(e) =>
                updateProp(prop.id, { rotationY: Number(e.target.value) })
              }
            />
          </div>

          <div className="slider-row">
            <label>
              <span>Scale</span>
              <span>{prop.scale.toFixed(2)}×</span>
            </label>
            <input
              type="range"
              min={0.4}
              max={2.4}
              step={0.05}
              value={prop.scale}
              onChange={(e) =>
                updateProp(prop.id, { scale: Number(e.target.value) })
              }
            />
          </div>
        </>
      )}

      {/* LIGHT INSPECTOR */}
      {light && (
        <>
          <div className="inspector-card-header">
            <div className="top-group" style={{ flex: 1, minWidth: 0 }}>
              {light.kind === 'floor_lamp' ? (
                <LampFloor size={12} className="bezel-icon" />
              ) : light.kind === 'practical_bulb' ? (
                <Sparkles size={12} className="bezel-icon" />
              ) : (
                <Sun size={12} className="bezel-icon" />
              )}
              <span className="roster-label">{light.label}</span>
            </div>
            <div className="top-group">
              <button
                className={`hw-mini-btn ${light.enabled ? 'active-ivory' : ''}`}
                onClick={() => updateLight(light.id, { enabled: !light.enabled })}
              >
                {light.enabled ? 'ON' : 'OFF'}
              </button>
              <button className="hw-mini-btn" onClick={duplicateSelected} title="Duplicate">
                <Copy size={11} />
              </button>
              <button
                className="hw-mini-btn"
                onClick={() => deleteLight(light.id)}
                title="Delete light"
              >
                <Trash2 size={11} />
              </button>
              <button
                className="hw-mini-btn"
                onClick={() => setSelected(null)}
                title="Dismiss (Esc)"
                aria-label="Close inspector"
              >
                <X size={11} />
              </button>
            </div>
          </div>

          <div className="slider-row">
            <label>
              <span>Intensity</span>
              <span>{light.intensity.toFixed(1)}</span>
            </label>
            <input
              type="range"
              min={0.1}
              max={5.0}
              step={0.1}
              value={light.intensity}
              onChange={(e) =>
                updateLight(light.id, { intensity: Number(e.target.value) })
              }
            />
          </div>

          <div className="slider-row">
            <label>
              <span>Height</span>
              <span>{light.position.y.toFixed(1)} ft</span>
            </label>
            <input
              type="range"
              min={light.kind === 'floor_lamp' ? 2.6 : light.kind === 'key_light' ? 1.5 : 0.4}
              max={light.kind === 'floor_lamp' ? 10.5 : 13.0}
              step={0.1}
              value={light.position.y}
              onChange={(e) =>
                updateLight(light.id, {
                  position: { ...light.position, y: Number(e.target.value) },
                })
              }
            />
          </div>
        </>
      )}
    </div>
  );
};
