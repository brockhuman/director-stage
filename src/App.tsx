import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StageViewportEngine } from './scene/StageViewportEngine';
import { TopBar } from './ui/TopBar';
import { StagePalette } from './ui/StagePalette';
import { MonitorHud } from './ui/MonitorHud';
import { AutomationDeck } from './ui/AutomationDeck';

export const App: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<StageViewportEngine | null>(null);
  const [splitRatio] = useState(0.5);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new StageViewportEngine(canvas);
    engine.setSplitRatio(splitRatio);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [splitRatio]);

  const handleCapturePng = useCallback(() => {
    engineRef.current?.captureMonitorPng(true);
    showToast('Captured Cinema Monitor PNG still');
  }, [showToast]);

  return (
    <div className="app-shell">
      <TopBar onCapturePng={handleCapturePng} onToast={showToast} />

      <main className="viewport-stage">
        <canvas ref={canvasRef} className="stage-canvas" />

        <div className="split-divider" style={{ left: `${splitRatio * 100}%` }} />

        <div className="pane-badge left">STAGE DIORAMA • 30×30×14 FT</div>
        <div className="pane-badge-hint">
          Drag: Move • Shift+Drag: Height • Right-Drag: Orbit • Scroll: Zoom • Q/E: Rotate • R: Sit/Stand
        </div>

        <StagePalette />
        <MonitorHud splitRatio={splitRatio} />
      </main>

      <AutomationDeck />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
