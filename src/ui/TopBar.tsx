import React, { useRef } from 'react';
import {
  Camera,
  Download,
  FileCode2,
  FolderOpen,
  Lock,
  RotateCcw,
  Save,
  Unlock,
  Video,
} from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { FramingPreset, RigMode } from '../types/scene';
import { downloadGLB, safeFileStem } from '../export/exportGlb';
import { downloadBlenderPy } from '../export/exportBlenderPy';

interface TopBarProps {
  onCapturePng: () => void;
  onToast: (msg: string) => void;
}

const RIG_MODES: Array<{ id: RigMode; label: string }> = [
  { id: 'tripod', label: 'Tripod' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'dolly', label: 'Dolly Track' },
  { id: 'crane', label: 'Crane' },
];

const FRAMING_PRESETS: Array<{ id: FramingPreset; label: string }> = [
  { id: 'CU', label: 'CU' },
  { id: 'MS', label: 'MS' },
  { id: 'WS', label: 'WS' },
  { id: 'OTS', label: 'OTS' },
  { id: 'LOW_ANGLE', label: 'Low' },
  { id: 'BIRD_EYE', label: "Bird's" },
];

export const TopBar: React.FC<TopBarProps> = ({ onCapturePng, onToast }) => {
  const takeName = useDirectorStore((s) => s.takeName);
  const setTakeName = useDirectorStore((s) => s.setTakeName);
  const rigMode = useDirectorStore((s) => s.rig.mode);
  const handheldEnabled = useDirectorStore((s) => s.rig.handheld.enabled);
  const lockedActorId = useDirectorStore((s) => s.rig.lockedActorId);
  const setRigMode = useDirectorStore((s) => s.setRigMode);
  const updateHandheld = useDirectorStore((s) => s.updateHandheld);
  const applyFramingPreset = useDirectorStore((s) => s.applyFramingPreset);
  const toggleSubjectLock = useDirectorStore((s) => s.toggleSubjectLock);
  const getSnapshot = useDirectorStore((s) => s.getSnapshot);
  const exportProjectJson = useDirectorStore((s) => s.exportProjectJson);
  const importProjectJson = useDirectorStore((s) => s.importProjectJson);
  const resetStudio = useDirectorStore((s) => s.resetStudio);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleExportGlb = async () => {
    try {
      const snap = getSnapshot();
      const file = await downloadGLB(snap);
      onToast(`Exported editable 3D room + camera take: ${file}`);
    } catch (err) {
      onToast(`GLB export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  };

  const handleExportBlenderPy = () => {
    const snap = getSnapshot();
    const pyFile = downloadBlenderPy(snap);
    onToast(`Exported Blender optical importer: ${pyFile}`);
  };

  const handleSaveJson = () => {
    const json = exportProjectJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeFileStem(takeName)}.director.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast(`Saved project JSON`);
  };

  const handleLoadJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const ok = importProjectJson(String(reader.result ?? ''));
      onToast(ok ? `Loaded ${file.name}` : `Invalid project file`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <header className="top-bar">
      <div className="top-group">
        <span className="brand-tag">
          <Video size={14} />
          Director Stage
        </span>
        <input
          className="take-input"
          value={takeName}
          onChange={(e) => setTakeName(e.target.value)}
          title="Take Name"
          aria-label="Take Name"
        />

        <div className="divider" />

        <div className="pill-group" role="group" aria-label="Rig Mode">
          {RIG_MODES.map((m) => (
            <button
              key={m.id}
              className={`btn ${rigMode === m.id ? 'active' : ''}`}
              onClick={() => setRigMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          className={`btn subtle ${handheldEnabled ? 'active-cyan' : ''}`}
          onClick={() => updateHandheld({ enabled: !handheldEnabled })}
          title="Additive handheld breathing & micro-sway"
        >
          Handheld
        </button>
      </div>

      <div className="top-group">
        <div className="pill-group" role="group" aria-label="Subject Framing Presets">
          {FRAMING_PRESETS.map((p) => (
            <button
              key={p.id}
              className="btn"
              onClick={() => applyFramingPreset(p.id)}
              title={`Snap camera to ${p.label} on selected actor`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <button
          className={`btn subtle ${lockedActorId ? 'active-emerald' : ''}`}
          onClick={toggleSubjectLock}
          title="Keep camera aim locked to actor when dragging them"
        >
          {lockedActorId ? <Lock size={12} /> : <Unlock size={12} />}
          {lockedActorId ? 'Locked' : 'Lock'}
        </button>
      </div>

      <div className="top-group">
        <button className="btn primary" onClick={handleExportGlb} title="Export full editable 30x30 room + animated camera (.glb)">
          <Download size={12} />
          Export .GLB
        </button>
        <button className="btn subtle" onClick={handleExportBlenderPy} title="Download Blender companion script for animated focal length & DoF">
          <FileCode2 size={12} />
          Blender .PY
        </button>
        <button className="btn subtle" onClick={onCapturePng} title="Capture Cinema Monitor Still (.png)">
          <Camera size={12} />
          Still
        </button>
        <button className="btn subtle" onClick={handleSaveJson} title="Save Project (.director.json)">
          <Save size={12} />
        </button>
        <button className="btn subtle" onClick={() => fileInputRef.current?.click()} title="Load Project (.director.json)">
          <FolderOpen size={12} />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={handleLoadJson}
        />
        <button
          className="btn subtle"
          onClick={() => {
            resetStudio();
            onToast('Reset to starter 30×30 studio');
          }}
          title="Reset Starter Studio"
        >
          <RotateCcw size={12} />
        </button>
      </div>
    </header>
  );
};
