import React from 'react';
import { Lock, Plus, SlidersHorizontal, Unlock } from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { AspectRatioPreset, FramingPreset, SensorFormat } from '../types/scene';
import { PRIME_FOCAL_LENGTHS } from '../engine/optics';
import { HardwareKnob } from './HardwareKnob';
import { HardwareFader } from './HardwareFader';

interface ControlDeskProps {
  splitRatio: number;
}

const FRAMING_PRESETS: Array<{ id: FramingPreset; label: string }> = [
  { id: 'CU', label: 'CU' },
  { id: 'MS', label: 'MS' },
  { id: 'WS', label: 'WS' },
  { id: 'OTS', label: 'OTS' },
  { id: 'LOW_ANGLE', label: 'Low' },
  { id: 'BIRD_EYE', label: "Bird's" },
];

const ASPECT_PRESETS: AspectRatioPreset[] = ['2.39:1', '1.85:1', '16:9', '4:3'];

export const ControlDesk: React.FC<ControlDeskProps> = ({ splitRatio }) => {
  const rig = useDirectorStore((s) => s.rig);
  const optics = useDirectorStore((s) => s.optics);
  const lights = useDirectorStore((s) => s.lights);
  const houseLightIntensity = useDirectorStore((s) => s.houseLightIntensity);
  const selected = useDirectorStore((s) => s.selected);

  const applyFramingPreset = useDirectorStore((s) => s.applyFramingPreset);
  const toggleSubjectLock = useDirectorStore((s) => s.toggleSubjectLock);
  const setFocalLengthMm = useDirectorStore((s) => s.setFocalLengthMm);
  const setFocusDistanceFt = useDirectorStore((s) => s.setFocusDistanceFt);
  const setTStop = useDirectorStore((s) => s.setTStop);
  const setSensor = useDirectorStore((s) => s.setSensor);
  const setAspectRatio = useDirectorStore((s) => s.setAspectRatio);
  const updateOptics = useDirectorStore((s) => s.updateOptics);
  const updateRigPosition = useDirectorStore((s) => s.updateRigPosition);
  const setRollDeg = useDirectorStore((s) => s.setRollDeg);
  const setDollyProgress = useDirectorStore((s) => s.setDollyProgress);
  const addDollyPoint = useDirectorStore((s) => s.addDollyPoint);
  const toggleDollyClosed = useDirectorStore((s) => s.toggleDollyClosed);
  const updateOrbit = useDirectorStore((s) => s.updateOrbit);
  const updateCrane = useDirectorStore((s) => s.updateCrane);
  const updateLight = useDirectorStore((s) => s.updateLight);
  const setHouseLightIntensity = useDirectorStore((s) => s.setHouseLightIntensity);
  const beginGesture = useDirectorStore((s) => s.beginGesture);
  const endGesture = useDirectorStore((s) => s.endGesture);

  // Smart Light Knob: targets selected light, else first Key Light, else House Lights (strictly manual, zero automation)
  const selectedLight =
    selected?.kind === 'light' ? lights.find((l) => l.id === selected.id) : null;
  const fallbackKey = lights.find((l) => l.kind === 'key_light') ?? lights[0] ?? null;
  const activeLight = selectedLight ?? fallbackKey;

  return (
    <div className="control-desk-upper">
      {/* SUB-ROW A: Framing Presets (Left) + Prime Lenses & Gate (Right) */}
      <div className="desk-strip-row">
        <div className="desk-strip-half" style={{ width: `${splitRatio * 100}%` }}>
          <div className="hw-preset-bank">
            {FRAMING_PRESETS.map((p) => (
              <button
                key={p.id}
                className="hw-preset-btn"
                onClick={() => applyFramingPreset(p.id)}
                title={`Snap camera to ${p.label}`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            className={`hw-lock-btn ${rig.lockedActorId ? 'on' : ''}`}
            onClick={toggleSubjectLock}
            title="Lock camera aim onto character"
          >
            {rig.lockedActorId ? <Lock size={12} /> : <Unlock size={12} />}
            <span>{rig.lockedActorId ? 'Locked' : 'Lock'}</span>
          </button>
        </div>

        <div
          className="desk-strip-half desk-strip-right"
          style={{ width: `${(1 - splitRatio) * 100}%` }}
        >
          <div className="hw-preset-bank" role="group" aria-label="Prime Lenses">
            {PRIME_FOCAL_LENGTHS.map((mm) => {
              const active = Math.round(optics.focalLengthMm) === mm;
              return (
                <button
                  key={mm}
                  className={`hw-preset-btn ${active ? 'ivory' : ''}`}
                  onClick={() => {
                    beginGesture(['lens.focalLengthMm']);
                    setFocalLengthMm(mm);
                    window.setTimeout(() => endGesture(['lens.focalLengthMm']), 60);
                  }}
                >
                  {active ? `${mm} mm` : mm}
                </button>
              );
            })}
          </div>

          <div className="desk-optics-meta">
            <select
              className="hw-inline-select"
              value={optics.sensor}
              aria-label="Sensor Gate"
              onChange={(e) => setSensor(e.target.value as SensorFormat)}
            >
              <option value="full_frame">FF</option>
              <option value="super35">S35</option>
            </select>

            <select
              className="hw-inline-select"
              value={optics.aspectRatio}
              aria-label="Aspect Ratio"
              onChange={(e) => setAspectRatio(e.target.value as AspectRatioPreset)}
            >
              {ASPECT_PRESETS.map((ar) => (
                <option key={ar} value={ar}>
                  {ar}
                </option>
              ))}
            </select>

            <button
              className={`hw-dof-toggle ${optics.dofEnabled ? 'on' : ''}`}
              onClick={() => updateOptics({ dofEnabled: !optics.dofEnabled })}
              title="Toggle Physical Depth of Field"
            >
              <span className="hw-dof-dot" />
              DoF
            </button>
          </div>
        </div>
      </div>

      {/* SUB-ROW B: Hardware Linear Fader + Smart Light Knob (Left) | 5 Rotary Optics/Rig Encoders (Right) */}
      <div className="desk-hardware-row">
        <div className="desk-hardware-left" style={{ width: `${splitRatio * 100}%` }}>
          {rig.mode === 'dolly' ? (
            <HardwareFader
              headerLeft={
                <>
                  <SlidersHorizontal size={12} className="fader-icon" />
                  <span className="fader-title">Dolly track</span>
                  <span className="fader-sub">{rig.dolly.points.length} pins</span>
                </>
              }
              headerRight={`${(rig.dolly.progress * 100).toFixed(1)}%`}
              value={rig.dolly.progress}
              min={0}
              max={1}
              onGestureStart={() => beginGesture(['rig.dollyU'])}
              onGestureEnd={() => endGesture(['rig.dollyU'])}
              onChange={setDollyProgress}
              footer={
                <>
                  <button className="hw-sub-btn" onClick={addDollyPoint}>
                    <Plus size={11} /> Add pin
                  </button>
                  <button
                    className={`hw-sub-btn ${rig.dolly.closed ? 'on' : ''}`}
                    onClick={toggleDollyClosed}
                  >
                    {rig.dolly.closed ? 'Closed rail' : 'Open rail'}
                  </button>
                </>
              }
            />
          ) : rig.mode === 'orbit' ? (
            <HardwareFader
              headerLeft={
                <>
                  <SlidersHorizontal size={12} className="fader-icon" />
                  <span className="fader-title">Orbit azimuth</span>
                  <span className="fader-sub">r = {rig.orbit.radiusFt.toFixed(1)} ft</span>
                </>
              }
              headerRight={`${Math.round(rig.orbit.azimuthDeg)}°`}
              value={rig.orbit.azimuthDeg}
              min={-180}
              max={180}
              onGestureStart={() => beginGesture(['rig.orbitAzimuth'])}
              onGestureEnd={() => endGesture(['rig.orbitAzimuth'])}
              onChange={(v) => updateOrbit({ azimuthDeg: v })}
              footer={
                <div className="hw-mini-inline-slider">
                  <span>Radius</span>
                  <input
                    type="range"
                    min={2}
                    max={18}
                    step={0.2}
                    value={rig.orbit.radiusFt}
                    onChange={(e) => updateOrbit({ radiusFt: Number(e.target.value) })}
                  />
                </div>
              }
            />
          ) : rig.mode === 'crane' ? (
            <HardwareFader
              headerLeft={
                <>
                  <SlidersHorizontal size={12} className="fader-icon" />
                  <span className="fader-title">Crane boom</span>
                  <span className="fader-sub">swing {Math.round(rig.crane.swingDeg)}°</span>
                </>
              }
              headerRight={`${Math.round(rig.crane.boomDeg)}°`}
              value={rig.crane.boomDeg}
              min={-15}
              max={60}
              onGestureStart={() => beginGesture(['rig.craneBoom'])}
              onGestureEnd={() => endGesture(['rig.craneBoom'])}
              onChange={(v) => updateCrane({ boomDeg: v })}
              footer={
                <div className="hw-mini-inline-slider">
                  <span>Swing</span>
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
              }
            />
          ) : (
            <HardwareFader
              headerLeft={
                <>
                  <SlidersHorizontal size={12} className="fader-icon" />
                  <span className="fader-title">Tripod truck</span>
                  <span className="fader-sub">L / R floor</span>
                </>
              }
              headerRight={`${rig.position.x.toFixed(1)} ft`}
              value={rig.position.x}
              min={-14}
              max={14}
              onGestureStart={() => beginGesture(['rig.posX'])}
              onGestureEnd={() => endGesture(['rig.posX'])}
              onChange={(x) => updateRigPosition({ ...rig.position, x })}
            />
          )}

          {/* Smart Light Knob (strictly manual, zero automation) */}
          <div className="hw-light-knob-wrap">
            {activeLight ? (
              <HardwareKnob
                label={activeLight.label}
                valueText={activeLight.enabled ? activeLight.intensity.toFixed(1) : 'OFF'}
                value={activeLight.intensity}
                min={0.1}
                max={5.0}
                defaultValue={activeLight.kind === 'key_light' ? 2.2 : 1.5}
                step={0.1}
                onChange={(v) => updateLight(activeLight.id, { intensity: v, enabled: true })}
              />
            ) : (
              <HardwareKnob
                label="House lights"
                valueText={`${Math.round(houseLightIntensity * 100)}%`}
                value={houseLightIntensity}
                min={0}
                max={1.5}
                defaultValue={0.85}
                step={0.05}
                onChange={setHouseLightIntensity}
              />
            )}
          </div>
        </div>

        {/* Right Half: 5 Matched Hardware Rotary Encoders */}
        <div
          className="desk-hardware-right"
          style={{ width: `${(1 - splitRatio) * 100}%` }}
        >
          <HardwareKnob
            label="Zoom"
            valueText={`${Math.round(optics.focalLengthMm)} mm`}
            value={optics.focalLengthMm}
            min={14}
            max={200}
            defaultValue={35}
            step={1}
            onGestureStart={() => beginGesture(['lens.focalLengthMm'])}
            onGestureEnd={() => endGesture(['lens.focalLengthMm'])}
            onChange={setFocalLengthMm}
          />

          <HardwareKnob
            label="Rack focus"
            valueText={`${optics.focusDistanceFt.toFixed(1)} ft`}
            value={optics.focusDistanceFt}
            min={1.5}
            max={38}
            defaultValue={10.9}
            step={0.1}
            onGestureStart={() => beginGesture(['lens.focusDistanceFt'])}
            onGestureEnd={() => endGesture(['lens.focusDistanceFt'])}
            onChange={setFocusDistanceFt}
            subAction={
              <button
                className={`hw-af-pill ${optics.autoFocusAim ? 'on' : ''}`}
                onClick={() => updateOptics({ autoFocusAim: !optics.autoFocusAim })}
                title="Toggle Auto-Focus on Aim Target"
              >
                AF
              </button>
            }
          />

          <HardwareKnob
            label="Aperture"
            valueText={`T${optics.tStop.toFixed(1)}`}
            value={optics.tStop}
            min={1.4}
            max={16}
            defaultValue={2.0}
            step={0.1}
            onGestureStart={() => beginGesture(['lens.tStop'])}
            onGestureEnd={() => endGesture(['lens.tStop'])}
            onChange={setTStop}
          />

          <HardwareKnob
            label="Pedestal"
            valueText={`${rig.position.y.toFixed(1)} ft`}
            value={rig.position.y}
            min={0.8}
            max={13.0}
            defaultValue={5.2}
            step={0.1}
            onGestureStart={() => beginGesture(['rig.height'])}
            onGestureEnd={() => endGesture(['rig.height'])}
            onChange={(y) => updateRigPosition({ ...rig.position, y })}
          />

          <HardwareKnob
            label="Roll"
            valueText={`${rig.rollDeg.toFixed(1)}°`}
            value={rig.rollDeg}
            min={-35}
            max={35}
            defaultValue={0}
            step={0.5}
            onGestureStart={() => beginGesture(['rig.roll'])}
            onGestureEnd={() => endGesture(['rig.roll'])}
            onChange={setRollDeg}
          />
        </div>
      </div>
    </div>
  );
};
