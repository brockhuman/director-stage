import React from 'react';
import { useDirectorStore } from '../state/store';

export const MocapHudOverlay: React.FC = () => {
  const mocap = useDirectorStore((s) => s.mocap);
  const camRecord = useDirectorStore((s) => s.camRecord);
  const actors = useDirectorStore((s) => s.actors);
  const cameraTracks = useDirectorStore((s) => s.cameraTracks);
  const currentTime = useDirectorStore((s) => s.timeline.currentTime);
  const durationSec = useDirectorStore((s) => s.timeline.durationSec);

  const isActorActive = mocap.phase === 'countdown' || mocap.phase === 'recording';
  const isCamActive = camRecord.phase === 'countdown' || camRecord.phase === 'recording';

  if (!isActorActive && !isCamActive) {
    return null;
  }

  if (isCamActive) {
    const trackName =
      cameraTracks.find((t) => t.id === camRecord.targetTrackId)?.name ?? 'V1';
    if (camRecord.phase === 'countdown') {
      return (
        <div className="mocap-countdown-overlay" aria-live="polite">
          <div className="mocap-countdown-card">
            <div className="mocap-countdown-num">{camRecord.countdownRemaining}</div>
            <div className="mocap-countdown-sub">Camera Take ({trackName}) · Ready</div>
          </div>
        </div>
      );
    }
    return (
      <div className="mocap-rec-tally" aria-live="polite">
        <span className="mocap-rec-dot" />
        <span className="mocap-rec-label">REC CAM</span>
        <span className="mocap-rec-actor">{trackName}</span>
        <span className="mocap-rec-time">
          {currentTime.toFixed(1)}s / {durationSec.toFixed(1)}s
        </span>
      </div>
    );
  }

  const actor = actors.find((a) => a.id === mocap.activeActorId);
  const actorLabel = actor?.label ?? 'Actor';

  if (mocap.phase === 'countdown') {
    return (
      <div className="mocap-countdown-overlay" aria-live="polite">
        <div className="mocap-countdown-card">
          <div className="mocap-countdown-num">{mocap.countdownRemaining}</div>
          <div className="mocap-countdown-sub">{actorLabel} · Step into frame</div>
        </div>
      </div>
    );
  }

  return (
    <div className="mocap-rec-tally" aria-live="polite">
      <span className="mocap-rec-dot" />
      <span className="mocap-rec-label">REC</span>
      <span className="mocap-rec-actor">{actorLabel}</span>
      <span className="mocap-rec-time">
        {currentTime.toFixed(1)}s / {durationSec.toFixed(1)}s
      </span>
    </div>
  );
};
