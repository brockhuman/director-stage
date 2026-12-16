import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  Download,
  FileCode2,
  FolderOpen,
  RotateCcw,
  Save,
} from 'lucide-react';
import { useDirectorStore } from '../state/store';
import type { RigMode } from '../types/scene';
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

export const TopBar: React.FC<TopBarProps> = ({ onCapturePng, onToast }) => {
  const [exportOpen, setExportOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const takeName = useDirectorStore((s) => s.takeName);
  const setTakeName = useDirectorStore((s) => s.setTakeName);
  const rigMode = useDirectorStore((s) => s.rig.mode);
  const handheldEnabled = useDirectorStore((s) => s.rig.handheld.enabled);
  const setRigMode = useDirectorStore((s) => s.setRigMode);
  const updateHandheld = useDirectorStore((s) => s.updateHandheld);
  const getSnapshot = useDirectorStore((s) => s.getSnapshot);
  const exportProjectJson = useDirectorStore((s) => s.exportProjectJson);
  const importProjectJson = useDirectorStore((s) => s.importProjectJson);
  const resetStudio = useDirectorStore((s) => s.resetStudio);

  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: PointerEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [exportOpen]);

  const handleExportGlb = async () => {
    setExportOpen(false);
    try {
      const snap = getSnapshot();
      const file = await downloadGLB(snap);
      onToast(`Exported editable 3D room + camera take: ${file}`);
    } catch (err) {
      onToast(`GLB export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  };

  const handleExportBlenderPy = () => {
    setExportOpen(false);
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
        <span className="brand-mark">
          <span className="brand-glyph" aria-hidden="true">D</span>
          Director Stage
        </span>
        <span className="top-sep" />
        <input
          className="take-input"
          value={takeName}
          onChange={(e) => setTakeName(e.target.value)}
          title="Take Name"
          aria-label="Take Name"
        />
      </div>

      <div className="top-group">
        <div className="hw-keycap-bank" role="group" aria-label="Rig Mode">
          {RIG_MODES.map((m) => (
            <button
              key={m.id}
              className={`hw-keycap ${rigMode === m.id ? 'ivory' : ''}`}
              onClick={() => setRigMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          className={`hw-text-toggle ${handheldEnabled ? 'on' : ''}`}
          onClick={() => updateHandheld({ enabled: !handheldEnabled })}
          title="Additive handheld breathing & micro-sway"
        >
          Handheld
        </button>
      </div>

      <div className="top-group">
        <button
          className="hw-icon-btn"
          onClick={() => fileInputRef.current?.click()}
          title="Load Project (.director.json)"
          aria-label="Load Project"
        >
          <FolderOpen size={14} />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={handleLoadJson}
        />
        <button
          className="hw-icon-btn"
          onClick={handleSaveJson}
          title="Save Project (.director.json)"
          aria-label="Save Project"
        >
          <Save size={14} />
        </button>
        <button
          className="hw-icon-btn"
          onClick={onCapturePng}
          title="Capture Cinema Monitor Still (.png)"
          aria-label="Capture Still"
        >
          <Camera size={14} />
        </button>
        <button
          className="hw-icon-btn"
          onClick={() => {
            resetStudio();
            onToast('Reset to starter 30×30 studio');
          }}
          title="Reset Starter Studio"
          aria-label="Reset Studio"
        >
          <RotateCcw size={13} />
        </button>

        <div ref={exportRef} className="export-menu-wrap">
          <button
            className={`hw-export-btn ${exportOpen ? 'open' : ''}`}
            onClick={() => setExportOpen((o) => !o)}
          >
            <Download size={12} />
            Export
            <ChevronDown size={12} />
          </button>

          {exportOpen && (
            <div className="export-dropdown">
              <button className="export-item" onClick={handleExportGlb}>
                <Download size={13} />
                <div>
                  <div className="export-item-title">Export 3D Take (.GLB)</div>
                  <div className="export-item-sub">Editable metric room + actors + lights + camera</div>
                </div>
              </button>
              <button className="export-item" onClick={handleExportBlenderPy}>
                <FileCode2 size={13} />
                <div>
                  <div className="export-item-title">Blender Importer (.PY)</div>
                  <div className="export-item-sub">Auto-binds lens zoom &amp; DoF keyframes</div>
                </div>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
