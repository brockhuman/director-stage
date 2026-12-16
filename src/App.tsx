import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { StageViewportEngine } from './scene/StageViewportEngine';
import { TopBar } from './ui/TopBar';
import { MonitorBezelBar } from './ui/MonitorBezelBar';
import { MonitorHud } from './ui/MonitorHud';
import { SelectionInspectorCard } from './ui/SelectionInspectorCard';
import { MocapHudOverlay } from './ui/MocapHudOverlay';
import { ControlDesk } from './ui/ControlDesk';
import { TimelineNLE } from './ui/TimelineNLE';

export const App: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<StageViewportEngine | null>(null);
  const [splitRatio] = useState(0.5);
  const [deskVisible, setDeskVisible] = useState(true);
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

  const toggleDesk = () => setDeskVisible((v) => !v);

  return (
    <div className="app-shell">
      <TopBar onCapturePng={handleCapturePng} onToast={showToast} />

      <div className="monitor-bay">
        <MonitorBezelBar splitRatio={splitRatio} />

        <main className="viewport-stage">
          <canvas ref={canvasRef} className="stage-canvas" />
          <div className="split-divider" style={{ left: `${splitRatio * 100}%` }} />
          <SelectionInspectorCard />
          <MocapHudOverlay />
          <MonitorHud splitRatio={splitRatio} />
        </main>
      </div>

      {deskVisible && (
        <div className="desk-container">
          <ControlDesk splitRatio={splitRatio} />
          <TimelineNLE />
        </div>
      )}

      <footer className="desk-pager-bar">
        <div className="desk-pager-pill">
          <button
            className="desk-pager-arrow"
            onClick={toggleDesk}
            aria-label="Previous desk view"
          >
            <ChevronLeft size={12} />
          </button>
          <button className="desk-pager-center" onClick={toggleDesk}>
            <span className="desk-pager-count">{deskVisible ? '1 / 2' : '2 / 2'}</span>
            <span>{deskVisible ? 'Control desk' : 'Monitors only'}</span>
            {deskVisible ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
          <button
            className="desk-pager-arrow"
            onClick={toggleDesk}
            aria-label="Next desk view"
          >
            <ChevronRight size={12} />
          </button>
        </div>
      </footer>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
