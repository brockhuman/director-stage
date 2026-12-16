import React, { useRef } from 'react';
import { useDirectorStore } from '../state/store';

interface HardwareFaderProps {
  headerLeft: React.ReactNode;
  headerRight: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  footer?: React.ReactNode;
}

const TICK_COUNT = 37;

export const HardwareFader: React.FC<HardwareFaderProps> = ({
  headerLeft,
  headerRight,
  value,
  min,
  max,
  onChange,
  onGestureStart,
  onGestureEnd,
  footer,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const norm = Math.max(0, Math.min(1, (value - min) / Math.max(1e-6, max - min)));

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    onChange(min + frac * (max - min));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    useDirectorStore.getState().beginUndoBatch();
    onGestureStart?.();
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    useDirectorStore.getState().endUndoBatch();
    onGestureEnd?.();
  };

  return (
    <div className="hw-fader-bay">
      <div className="hw-fader-lcd">
        <div className="hw-fader-lcd-left">{headerLeft}</div>
        <div className="hw-fader-lcd-right">{headerRight}</div>
      </div>

      <div
        ref={trackRef}
        className="hw-fader-track"
        role="slider"
        tabIndex={0}
        aria-label="Rig Fader"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(3))}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className="hw-fader-ticks" aria-hidden="true">
          {Array.from({ length: TICK_COUNT }).map((_, i) => (
            <span
              key={i}
              className={`hw-fader-tick ${i % 6 === 0 ? 'major' : ''}`}
            />
          ))}
        </div>
        <div className="hw-fader-groove" />
        <div className="hw-fader-cap" style={{ left: `${norm * 100}%` }}>
          <span className="hw-fader-cap-line" />
        </div>
      </div>

      {footer && <div className="hw-fader-footer">{footer}</div>}
    </div>
  );
};
