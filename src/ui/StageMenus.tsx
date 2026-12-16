import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  Copy,
  LampFloor,
  Lightbulb,
  Lock,
  Sparkles,
  Sun,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { LightTemp, PropKind } from '../types/scene';
import { CHARACTER_SWATCHES, PROP_LABELS } from '../engine/props';

type MenuTab = 'set' | 'characters' | 'lights' | null;

const SET_DRESSING_KINDS: PropKind[] = [
  'table',
  'chair',
  'sofa',
  'potted_plant',
  'bookshelf',
  'wall_flat',
  'doorway_flat',
  'crate',
  'column',
];

const LIGHT_TEMPS: Array<{ id: LightTemp; label: string }> = [
  { id: 'warm', label: 'Warm' },
  { id: 'neutral', label: 'Neutral' },
  { id: 'cool', label: 'Cool' },
];

export const StageMenus: React.FC = () => {
  const [openMenu, setOpenMenu] = useState<MenuTab>(null);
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
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const toggle = (tab: Exclude<MenuTab, null>) => {
    setOpenMenu((prev) => (prev === tab ? null : tab));
  };

  const selectedProp =
    selected?.kind === 'prop' ? props.find((p) => p.id === selected.id) : null;

  return (
    <div ref={rootRef} className="stage-menu-bar">
      <div className="stage-menu-pills">
        <button
          className={`menu-pill ${openMenu === 'set' ? 'open' : ''}`}
          onClick={() => toggle('set')}
        >
          <Box size={12} />
          Set Dressing (0ms)
          <ChevronDown size={12} />
        </button>

        <button
          className={`menu-pill ${openMenu === 'characters' ? 'open' : ''}`}
          onClick={() => toggle('characters')}
        >
          <Users size={12} />
          Characters ({actors.length})
          <ChevronDown size={12} />
        </button>

        <button
          className={`menu-pill ${openMenu === 'lights' ? 'open' : ''}`}
          onClick={() => toggle('lights')}
        >
          <Sun size={12} />
          Lights ({lights.length})
          <ChevronDown size={12} />
        </button>
      </div>

      {/* 1. SET DRESSING (0ms) POPOVER */}
      {openMenu === 'set' && (
        <div className="menu-popover">
          <div className="palette-section-title">
            <span>Spawn Props (0ms)</span>
            <span>{props.length} on stage</span>
          </div>

          <div className="prop-grid">
            {SET_DRESSING_KINDS.map((kind) => (
              <button
                key={kind}
                className="prop-btn"
                onClick={() => spawnProp(kind)}
                title={`Spawn randomized ${PROP_LABELS[kind]}`}
              >
                + {PROP_LABELS[kind]}
              </button>
            ))}
          </div>

          {selectedProp && (
            <div className="inspector-box">
              <div className="palette-section-title">
                <span>Selected: {selectedProp.label}</span>
                <div className="top-group">
                  <button
                    className="btn subtle"
                    style={{ padding: '2px 5px' }}
                    onClick={duplicateSelected}
                    title="Duplicate"
                  >
                    <Copy size={11} />
                  </button>
                  <button
                    className="btn subtle"
                    style={{ padding: '2px 5px' }}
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
                        className="btn"
                        style={{ padding: '2px 4px' }}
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

      {/* 2. CHARACTERS POPOVER */}
      {openMenu === 'characters' && (
        <div className="menu-popover menu-popover-wide">
          <div className="row-between">
            <span className="palette-section-title">Characters</span>
            <button className="btn primary" style={{ padding: '3px 8px' }} onClick={spawnActor}>
              <UserPlus size={12} />+ Spawn Character
            </button>
          </div>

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
                      <span
                        className="swatch-dot"
                        style={{ background: actor.color }}
                      />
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
                        className={`btn subtle ${isLocked ? 'active-emerald' : ''}`}
                        style={{ padding: '2px 5px' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          lockCameraToActor(actor.id);
                        }}
                        title="Lock camera aim onto this character"
                      >
                        {isLocked ? <Lock size={11} /> : <Unlock size={11} />}
                      </button>
                      <button
                        className="btn subtle"
                        style={{ padding: '2px 6px', fontSize: 10 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleActorPose(actor.id);
                        }}
                        title="Toggle Standing / Sitting (R)"
                      >
                        {actor.pose === 'standing' ? 'Stand' : 'Sit'}
                      </button>
                      <button
                        className="btn"
                        style={{ padding: '2px 4px' }}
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

                  {/* Color Swatches + Custom Tint Picker */}
                  <div className="swatch-row" onClick={(e) => e.stopPropagation()}>
                    {CHARACTER_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        className={`swatch-btn ${
                          actor.color.toLowerCase() === hex.toLowerCase() ? 'active' : ''
                        }`}
                        style={{ background: hex }}
                        onClick={() => updateActor(actor.id, { color: hex })}
                        title={`Tint ${hex}`}
                        aria-label={`Set ${actor.label} color ${hex}`}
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

      {/* 3. LIGHTS POPOVER */}
      {openMenu === 'lights' && (
        <div className="menu-popover menu-popover-wide">
          {/* House Lights / Ambient Dimmer */}
          <div className="slider-row">
            <label>
              <span style={{ color: '#fde68a', fontWeight: 600 }}>HOUSE LIGHTS / AMBIENT</span>
              <span>{Math.round(houseLightIntensity * 100)}%</span>
            </label>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={houseLightIntensity}
              aria-label="House Lights Ambient Dimmer"
              onChange={(e) => setHouseLightIntensity(Number(e.target.value))}
            />
          </div>

          <div className="light-spawn-row">
            <button
              className="prop-btn"
              onClick={() => spawnLight('floor_lamp')}
              title="Visible practical floor lamp with glowing shade & warm pool"
            >
              <LampFloor size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />+ Floor Lamp
            </button>
            <button
              className="prop-btn"
              onClick={() => spawnLight('key_light')}
              title="Off-camera studio spot key light (hidden in cinema monitor)"
            >
              <Sun size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />+ Key Light
            </button>
            <button
              className="prop-btn"
              onClick={() => spawnLight('practical_bulb')}
              title="Small visible glowing orb light — place on tables or behind props"
            >
              <Lightbulb size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />+ Bulb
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
                        <LampFloor size={12} />
                      ) : light.kind === 'practical_bulb' ? (
                        <Sparkles size={12} />
                      ) : (
                        <Sun size={12} />
                      )}
                      {light.label}
                    </span>
                    <div className="top-group">
                      <button
                        className={`btn ${light.enabled ? 'active' : 'subtle'}`}
                        style={{ padding: '1px 6px', fontSize: 10 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          updateLight(light.id, { enabled: !light.enabled });
                        }}
                      >
                        {light.enabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        className="btn"
                        style={{ padding: '2px 4px' }}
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

                  {/* Minimalist Controls: Warm/Neutral/Cool, Intensity, Height */}
                  <div className="row-between" onClick={(e) => e.stopPropagation()}>
                    <div className="pill-group" style={{ flex: 1, justifyContent: 'space-between' }}>
                      {LIGHT_TEMPS.map((t) => (
                        <button
                          key={t.id}
                          className={`btn ${light.temp === t.id ? 'active' : ''}`}
                          style={{ flex: 1, padding: '2px 4px', fontSize: 10 }}
                          onClick={() => updateLight(light.id, { temp: t.id })}
                        >
                          {t.label}
                        </button>
                      ))}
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
  );
};
