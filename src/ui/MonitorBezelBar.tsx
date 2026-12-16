import React from 'react';
import { Box, Crosshair, Eye, Grid3x3, Target, Video } from 'lucide-react';
import { useDirectorStore } from '../state/store';
import { StagePopover } from './StagePopover';

interface MonitorBezelBarProps {
  splitRatio: number;
}

export const MonitorBezelBar: React.FC<MonitorBezelBarProps> = ({ splitRatio }) => {
  const optics = useDirectorStore((s) => s.optics);
  const fps = useDirectorStore((s) => s.timeline.fps);
  const clickToFocusMode = useDirectorStore((s) => s.clickToFocusMode);
  const setClickToFocusMode = useDirectorStore((s) => s.setClickToFocusMode);
  const updateOptics = useDirectorStore((s) => s.updateOptics);

  return (
    <div className="monitor-bezel-bar">
      <div className="monitor-bezel-half" style={{ width: `${splitRatio * 100}%` }}>
        <div className="bezel-title-group">
          <Box size={13} className="bezel-icon" />
          <span className="bezel-label">STAGE</span>
          <span className="bezel-meta">30 × 30 × 14 ft</span>
        </div>
        <StagePopover />
      </div>

      <div
        className="monitor-bezel-half monitor-bezel-right"
        style={{ width: `${(1 - splitRatio) * 100}%` }}
      >
        <div className="bezel-title-group">
          <Video size={13} className="bezel-icon" />
          <span className="bezel-label">CAM A</span>
          <span className="bezel-meta">
            {Math.round(optics.focalLengthMm)} mm &nbsp; T{optics.tStop.toFixed(1)} &nbsp;{' '}
            {optics.focusDistanceFt.toFixed(1)} ft &nbsp; {fps} fps
          </span>
        </div>

        <div className="bezel-toggles">
          <button
            className={`bezel-toggle-btn ${clickToFocusMode ? 'on' : ''}`}
            onClick={() => setClickToFocusMode(!clickToFocusMode)}
            title="Click anywhere in CAM A to rack focus"
          >
            <Target size={12} />
            <span>Focus</span>
          </button>
          <button
            className={`bezel-toggle-btn ${optics.focusPeaking ? 'on' : ''}`}
            onClick={() => updateOptics({ focusPeaking: !optics.focusPeaking })}
            title="Focus Peaking overlay"
          >
            <Eye size={12} />
            <span>Peaking</span>
          </button>
          <button
            className={`bezel-toggle-btn icon-only ${optics.showRuleOfThirds ? 'on' : ''}`}
            onClick={() => updateOptics({ showRuleOfThirds: !optics.showRuleOfThirds })}
            title="Rule of Thirds"
            aria-label="Rule of Thirds"
          >
            <Grid3x3 size={12} />
          </button>
          <button
            className={`bezel-toggle-btn icon-only ${optics.showCrosshair ? 'on' : ''}`}
            onClick={() => updateOptics({ showCrosshair: !optics.showCrosshair })}
            title="Center Crosshair"
            aria-label="Center Crosshair"
          >
            <Crosshair size={12} />
          </button>
        </div>
      </div>
    </div>
  );
};
