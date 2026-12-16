import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Copy,
  LampFloor,
  Layers,
  Lightbulb,
  Lock,
  Sparkles,
  Sun,
  Trash2,
  Unlock,
  UserPlus,
} from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { PropKind } from '../types/scene';
import { CHARACTER_SWATCHES, PROP_LABELS } from '../engine/props';

type PopoverTab = 'props' | 'cast' | 'lights';

const SET_DRESSING_KINDS: PropKind[] = [
  'table',
  'chair',
  'sofa',
  'easel',
  'potted_plant',
  'bookshelf',
  'wall_flat',
  'doorway_flat',
  'crate',
  'column',
];

export const StagePopover: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<PopoverTab>('props');
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = useDirectorStore((s) => s.selected);
  const actors = useDirectorStore((s) => s.actors);
  const props = useDirectorStore((s) => s.props);
  const lights = useDirectorStore((s) => s.lights);
  const houseLightIntensity = useDirectorStore((s) => s.houseLightIntensity);
  const lockedActorId = useDirectorStore((s) => s.rig.lockedActorId);

  const setSelected = useDirectorStore((s) => s.setSelected);
  const spawnProp = useDirectorStore((s) => s.spawnProp);
  const updateProp = useDirectorStore((s) => s.updateProp);
  const deleteProp = useDirectorStore((s) => s.deleteProp);
  const spawnActor = useDirectorStore((s) => s.spawnActor);
  const updateActor = useDirectorStore((s) => s.updateActor);
  const toggleActorPose = useDirectorStore((s) => s.toggleActorPose);
  const deleteActor = useDirectorStore((s) => s.deleteActor);
  const lockCameraToActor = useDirectorStore((s) => s.lockCameraToActor);
  const spawnLight = useDirectorStore((s) => s.spawnLight);
  const updateLight = useDirectorStore((s) => s.updateLight);
  const deleteLight = useDirectorStore((s) => s.deleteLight);
  const setHouseLightIntensity = useDirectorStore((s) => s.setHouseLightIntensity);
  const duplicateSelected = useDirectorStore((s) => s.duplicateSelected);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const selectedProp =
    selected?.kind === 'prop' ? props.find((p) => p.id === selected.id) : null;

  return (
    <div ref={rootRef} className="stage-popover-anchor">
      <button
        className={`bezel-trigger ${open ? 'open' : ''}`}
        onClick={() => setOpen((o) => !o)}
      >
        <Layers size={12} />
        <span>Stage</span>
        <ChevronDown size={12} />
      </button>

      {open && (
        <div className="stage-popover-panel">
          <div className="popover-tabs" role="tablist">
            <button
              role="tab"
              aria-selected={tab === 'props'}
              className={`popover-tab ${tab === 'props' ? 'active' : ''}`}
              onClick={() => setTab('props')}
            >
              Props ({props.length})
            </button>
            <button
              role="tab"
              aria-selected={tab === 'cast'}
              className={`popover-tab ${tab === 'cast' ? 'active' : ''}`}
              onClick={() => setTab('cast')}
            >
              Cast ({actors.length})
            </button>
            <button
              role="tab"
              aria-selected={tab === 'lights'}
              className={`popover-tab ${tab === 'lights' ? 'active' : ''}`}
              onClick={() => setTab('lights')}
            >
              Lights ({lights.length})
            </button>
          </div>

          {/* TAB 1: PROPS (0ms) */}
          {tab === 'props' && (
            <div className="popover-body">
              <div className="prop-grid">
                {SET_DRESSING_KINDS.map((kind) => (
                  <button
                    key={kind}
                    className="prop-btn"
                    onClick={() => spawnProp(kind)}
                    title={`Spawn ${PROP_LABELS[kind]} (0ms)`}
                  >
                    + {PROP_LABELS[kind]}
                  </button>
                ))}
              </div>

              {selectedProp && (
                <div className="inspector-box">
                  <div className="palette-section-title">
                    <span>{selectedProp.label}</span>
                    <div className="top-group">
                      <button
                        className="hw-mini-btn"
                        onClick={duplicateSelected}
                        title="Duplicate"
                      >
                        <Copy size={11} />
                      </button>
                      <button
                        className="hw-mini-btn"
                        onClick={() => deleteProp(selectedProp.id)}
                        title="Delete"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                  <div className="slider-row">
                    <label>
                      <span>Rotate</span>
                      <span>{Math.round((selectedProp.rotationY * 180) / Math.PI)}°</span>
                    </label>
                    <input
                      type="range"
                      min={-Math.PI}
                      max={Math.PI}
                      step={0.05}
                      value={selectedProp.rotationY}
                      onChange={(e) =>
                        updateProp(selectedProp.id, { rotationY: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="slider-row">
                    <label>
                      <span>Scale</span>
                      <span>{selectedProp.scale.toFixed(2)}×</span>
                    </label>
                    <input
                      type="range"
                      min={0.4}
                      max={2.4}
                      step={0.05}
                      value={selectedProp.scale}
                      onChange={(e) =>
                        updateProp(selectedProp.id, { scale: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>
              )}

              {props.length > 0 && (
                <div className="inspector-box">
                  <div className="palette-section-title">On Stage</div>
                  <div className="roster-list">
                    {props.map((p) => {
                      const isSel = selected?.kind === 'prop' && selected.id === p.id;
                      return (
                        <div
                          key={p.id}
                          className={`roster-row ${isSel ? 'selected' : ''}`}
                          onClick={() => setSelected({ kind: 'prop', id: p.id })}
                        >
                          <span className="roster-label">{p.label}</span>
                          <button
                            className="hw-mini-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteProp(p.id);
                            }}
                            title="Remove prop"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: CAST (NAMED & TINTED CHARACTERS) */}
          {tab === 'cast' && (
            <div className="popover-body">
              <button className="prop-btn" style={{ textAlign: 'center' }} onClick={spawnActor}>
                <UserPlus size={11} style={{ marginRight: 5, verticalAlign: '-1px' }} />
                Spawn Character
              </button>

              <div className="roster-list">
                {actors.map((actor) => {
                  const isSel = selected?.kind === 'actor' && selected.id === actor.id;
                  const isLocked = lockedActorId === actor.id;
                  return (
                    <div
                      key={actor.id}
                      className={`roster-card ${isSel ? 'selected' : ''}`}
                      onClick={() => setSelected({ kind: 'actor', id: actor.id })}
                    >
                      <div className="row-between">
                        <div className="top-group" style={{ flex: 1, minWidth: 0 }}>
                          <span className="swatch-dot" style={{ background: actor.color }} />
                          <input
                            className="inline-name-input"
                            value={actor.label}
                            aria-label={`Character name ${actor.label}`}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateActor(actor.id, { label: e.target.value })}
                          />
                        </div>
                        <div className="top-group">
                          <button
                            className={`hw-mini-btn ${isLocked ? 'active-emerald' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              lockCameraToActor(actor.id);
                            }}
                            title="Lock camera aim onto character"
                          >
                            {isLocked ? <Lock size={11} /> : <Unlock size={11} />}
                          </button>
                          <button
                            className="hw-mini-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleActorPose(actor.id);
                            }}
                            title="Toggle Standing / Sitting (R)"
                          >
                            {actor.pose === 'standing' ? 'Stand' : 'Sit'}
                          </button>
                          <button
                            className="hw-mini-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteActor(actor.id);
                            }}
                            title="Delete character"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>

                      <div className="swatch-row" onClick={(e) => e.stopPropagation()}>
                        {CHARACTER_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            className={`swatch-btn ${
                              actor.color.toLowerCase() === hex.toLowerCase() ? 'active' : ''
                            }`}
                            style={{ background: hex }}
                            onClick={() => updateActor(actor.id, { color: hex })}
                            aria-label={`Set ${actor.label} tint ${hex}`}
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

                      {isSel && (
                        <div className="slider-row" onClick={(e) => e.stopPropagation()}>
                          <label>
                            <span>Facing</span>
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
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: LIGHTS (PURE INTENSITY + HEIGHT + HOUSE DIMMER) */}
          {tab === 'lights' && (
            <div className="popover-body">
              <div className="slider-row">
                <label>
                  <span>HOUSE LIGHTS</span>
                  <span>{Math.round(houseLightIntensity * 100)}%</span>
                </label>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={houseLightIntensity}
                  aria-label="House Lights Dimmer"
                  onChange={(e) => setHouseLightIntensity(Number(e.target.value))}
                />
              </div>

              <div className="light-spawn-row">
                <button className="prop-btn" onClick={() => spawnLight('floor_lamp')}>
                  <LampFloor size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                  Lamp
                </button>
                <button className="prop-btn" onClick={() => spawnLight('key_light')}>
                  <Sun size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                  Key
                </button>
                <button className="prop-btn" onClick={() => spawnLight('practical_bulb')}>
                  <Lightbulb size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                  Bulb
                </button>
              </div>

              <div className="roster-list">
                {lights.map((light) => {
                  const isSel = selected?.kind === 'light' && selected.id === light.id;
                  const minY = light.kind === 'floor_lamp' ? 2.6 : light.kind === 'key_light' ? 1.5 : 0.4;
                  const maxY = light.kind === 'floor_lamp' ? 10.5 : 13.0;
                  return (
                    <div
                      key={light.id}
                      className={`roster-card ${isSel ? 'selected' : ''}`}
                      onClick={() => setSelected({ kind: 'light', id: light.id })}
                    >
                      <div className="row-between">
                        <span className="roster-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          {light.kind === 'floor_lamp' ? (
                            <LampFloor size={11} />
                          ) : light.kind === 'practical_bulb' ? (
                            <Sparkles size={11} />
                          ) : (
                            <Sun size={11} />
                          )}
                          {light.label}
                        </span>
                        <div className="top-group">
                          <button
                            className={`hw-mini-btn ${light.enabled ? 'active-ivory' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateLight(light.id, { enabled: !light.enabled });
                            }}
                          >
                            {light.enabled ? 'ON' : 'OFF'}
                          </button>
                          <button
                            className="hw-mini-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteLight(light.id);
                            }}
                            title="Delete light"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>

                      <div className="light-sliders-grid" onClick={(e) => e.stopPropagation()}>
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
                            min={minY}
                            max={maxY}
                            step={0.1}
                            value={light.position.y}
                            onChange={(e) =>
                              updateLight(light.id, {
                                position: { ...light.position, y: Number(e.target.value) },
                              })
                            }
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
