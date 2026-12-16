import React, { useEffect, useRef, useState } from 'react';
import { useDirectorStore } from '../state/store';
import { ASPECT_RATIOS } from '../engine/optics';
import { evaluateSequenceAtTime } from '../engine/cameraClips';

interface MonitorHudProps {
  splitRatio: number;
}

/**
 * Pure non-interactive Cinema Monitor overlay:
 * renders ONLY aspect-ratio letterbox/pillarbox mattes and optional thin guides — zero floating chrome.
 */
export const MonitorHud: React.FC<MonitorHudProps> = ({ splitRatio }) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ w: 600, h: 400 });

  const optics = useDirectorStore((s) => s.optics);
  const currentTime = useDirectorStore((s) => s.timeline.currentTime);
  const monitorMode = useDirectorStore((s) => s.monitorMode);
  const camRecordPhase = useDirectorStore((s) => s.camRecord.phase);
  const cameraTracks = useDirectorStore((s) => s.cameraTracks);
  const cameraClips = useDirectorStore((s) => s.cameraClips);

  const seqHit =
    monitorMode === 'edit' && camRecordPhase === 'idle'
      ? evaluateSequenceAtTime(cameraTracks, cameraClips, currentTime)
      : null;
  const activeAspectRatio = seqHit ? seqHit.sample.aspectRatio : optics.aspectRatio;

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

  const targetAspect = ASPECT_RATIOS[activeAspectRatio];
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

  return (
    <div
      ref={overlayRef}
      className="monitor-overlay"
      style={{ left: `${splitRatio * 100}%` }}
    >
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

      <div
        className="frameline-box"
        style={{ left: frameX, top: frameY, width: frameW, height: frameH }}
      >
        {optics.showRuleOfThirds && <div className="thirds-grid" />}
        {optics.showCrosshair && <div className="crosshair" />}
      </div>
    </div>
  );
};
