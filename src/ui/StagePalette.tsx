import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Plus, Sun, Trash2, UserPlus } from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { PropKind } from '../types/scene';
import { PROP_LABELS } from '../engine/props';

const PROP_KINDS: PropKind[] = [
  'table',
  'chair',
  'sofa',
  'potted_plant',
  'floor_lamp',
  'bookshelf',
  'wall_flat',
  'doorway_flat',
  'crate',
  'column',
];

export const StagePalette: React.FC = () => {
  const [collapsed, setCollapsed] = useState(false);

  const selected = useDirectorStore((s) => s.selected);
  const actors = useDirectorStore((s) => s.actors);
  const props = useDirectorStore((s) => s.props);
  const keyLight = useDirectorStore((s) => s.keyLight);
  const rig = useDirectorStore((s) => s.rig);

  const spawnActor = useDirectorStore((s) => s.spawnActor);
  const spawnProp = useDirectorStore((s) => s.spawnProp);
  const updateActor = useDirectorStore((s) => s.updateActor);
  const toggleActorPose = useDirectorStore((s) => s.toggleActorPose);
  const updateProp = useDirectorStore((s) => s.updateProp);
  const updateKeyLight = useDirectorStore((s) => s.updateKeyLight);
  const duplicateSelected = useDirectorStore((s) => s.duplicateSelected);
  const deleteSelected = useDirectorStore((s) => s.deleteSelected);
  const addDollyPoint = useDirectorStore((s) => s.addDollyPoint);
  const toggleDollyClosed = useDirectorStore((s) => s.toggleDollyClosed);
  const updateOrbit = useDirectorStore((s) => s.updateOrbit);
  const updateCrane = useDirectorStore((s) => s.updateCrane);
  const beginGesture = useDirectorStore((s) => s.beginGesture);
  const endGesture = useDirectorStore((s) => s.endGesture);

  const selectedActor =
    selected?.kind === 'actor' ? actors.find((a) => a.id === selected.id) : null;
  const selectedProp =
    selected?.kind === 'prop' ? props.find((p) => p.id === selected.id) : null;

  return (
    <aside className="stage-palette">
      <div
        className="palette-section-title"
        style={{ cursor: 'pointer' }}
        onClick={() => setCollapsed((c) => !c)}
      >
        <span>Set Dressing (0ms)</span>
        {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
      </div>

      {!collapsed && (
        <>
          <button className="btn subtle" onClick={spawnActor} style={{ justifyContent: 'flex-start' }}>
            <UserPlus size={12} />
            + Spawn Clay Actor
          </button>

          <div className="prop-grid">
            {PROP_KINDS.map((kind) => (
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

          {/* Active Rig Controls */}
          {rig.mode === 'dolly' && (
            <div className="inspector-box">
              <div className="palette-section-title">Dolly Track ({rig.dolly.points.length} pins)</div>
              <div className="row-between">
                <button className="btn subtle" onClick={addDollyPoint}>
                  <Plus size={11} /> Add Pin
                </button>
                <button
                  className={`btn subtle ${rig.dolly.closed ? 'active' : ''}`}
                  onClick={toggleDollyClosed}
                >
                  {rig.dolly.closed ? 'Closed Loop' : 'Open Rail'}
                </button>
              </div>
            </div>
          )}

          {rig.mode === 'orbit' && (
            <div className="inspector-box">
              <div className="palette-section-title">Orbit Rig</div>
              <div className="slider-row">
                <label>
                  <span>Radius</span>
                  <span>{rig.orbit.radiusFt.toFixed(1)} ft</span>
                </label>
                <input
                  type="range"
                  min={2}
                  max={18}
                  step={0.1}
                  value={rig.orbit.radiusFt}
                  onChange={(e) => updateOrbit({ radiusFt: Number(e.target.value) })}
                />
              </div>
              <div className="slider-row">
                <label>
                  <span>Azimuth</span>
                  <span>{Math.round(rig.orbit.azimuthDeg)}°</span>
                </label>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  value={rig.orbit.azimuthDeg}
                  onPointerDown={() => beginGesture(['rig.orbitAzimuth'])}
                  onPointerUp={() => endGesture(['rig.orbitAzimuth'])}
                  onChange={(e) => updateOrbit({ azimuthDeg: Number(e.target.value) })}
                />
              </div>
              <div className="slider-row">
                <label>
                  <span>Elevation</span>
                  <span>{Math.round(rig.orbit.elevationDeg)}°</span>
                </label>
                <input
                  type="range"
                  min={-15}
                  max={65}
                  step={1}
                  value={rig.orbit.elevationDeg}
                  onChange={(e) => updateOrbit({ elevationDeg: Number(e.target.value) })}
                />
              </div>
            </div>
          )}

          {rig.mode === 'crane' && (
            <div className="inspector-box">
              <div className="palette-section-title">Crane / Jib</div>
              <div className="slider-row">
                <label>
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
              <div className="slider-row">
                <label>
                  <span>Boom</span>
                  <span>{Math.round(rig.crane.boomDeg)}°</span>
                </label>
                <input
                  type="range"
                  min={-15}
                  max={60}
                  step={1}
                  value={rig.crane.boomDeg}
                  onPointerDown={() => beginGesture(['rig.craneBoom'])}
                  onPointerUp={() => endGesture(['rig.craneBoom'])}
                  onChange={(e) => updateCrane({ boomDeg: Number(e.target.value) })}
                />
              </div>
              <div className="slider-row">
                <label>
                  <span>Arm Reach</span>
                  <span>{rig.crane.armLengthFt.toFixed(1)} ft</span>
                </label>
                <input
                  type="range"
                  min={4}
                  max={15}
                  step={0.2}
                  value={rig.crane.armLengthFt}
                  onChange={(e) => updateCrane({ armLengthFt: Number(e.target.value) })}
                />
              </div>
            </div>
          )}

          {/* Selected Actor Inspector */}
          {selectedActor && (
            <div className="inspector-box">
              <div className="palette-section-title">
                <span>Actor {selectedActor.label}</span>
                <span>{selectedActor.pose}</span>
              </div>
              <div className="row-between">
                <button
                  className="btn subtle"
                  onClick={() => toggleActorPose(selectedActor.id)}
                >
                  {selectedActor.pose === 'standing' ? 'Sit Down (R)' : 'Stand Up (R)'}
                </button>
                <div className="top-group">
                  <button className="btn subtle" onClick={duplicateSelected} title="Duplicate">
                    <Copy size={11} />
                  </button>
                  <button className="btn subtle" onClick={deleteSelected} title="Delete">
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
              <div className="slider-row">
                <label>
                  <span>Facing</span>
                  <span>{Math.round((selectedActor.rotationY * 180) / Math.PI)}°</span>
                </label>
                <input
                  type="range"
                  min={-Math.PI}
                  max={Math.PI}
                  step={0.05}
                  value={selectedActor.rotationY}
                  onChange={(e) =>
                    updateActor(selectedActor.id, { rotationY: Number(e.target.value) })
                  }
                />
              </div>
            </div>
          )}

          {/* Selected Prop Inspector */}
          {selectedProp && (
            <div className="inspector-box">
              <div className="palette-section-title">
                <span>{selectedProp.label}</span>
                <div className="top-group">
                  <button className="btn subtle" onClick={duplicateSelected} title="Duplicate">
                    <Copy size={11} />
                  </button>
                  <button className="btn subtle" onClick={deleteSelected} title="Delete">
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

          {/* Key Light Mini Control */}
          <div className="inspector-box">
            <div className="palette-section-title">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Sun size={11} /> Key Light
              </span>
              <button
                className={`btn ${keyLight.enabled ? 'active' : ''}`}
                style={{ padding: '1px 6px', fontSize: 10 }}
                onClick={() => updateKeyLight({ enabled: !keyLight.enabled })}
              >
                {keyLight.enabled ? 'ON' : 'OFF'}
              </button>
            </div>
            {keyLight.enabled && (
              <div className="slider-row">
                <label>
                  <span>Intensity</span>
                  <span>{keyLight.intensity.toFixed(1)}</span>
                </label>
                <input
                  type="range"
                  min={0.2}
                  max={5.0}
                  step={0.1}
                  value={keyLight.intensity}
                  onChange={(e) => updateKeyLight({ intensity: Number(e.target.value) })}
                />
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
};
