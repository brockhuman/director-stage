import React, { useRef } from 'react';
import { useDirectorStore } from '../state/store';

interface HardwareKnobProps {
  label: string;
  valueText: string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  step?: number;
  onChange: (next: number) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  subAction?: React.ReactNode;
}

export const HardwareKnob: React.FC<HardwareKnobProps> = ({
  label,
  valueText,
  value,
  min,
  max,
  defaultValue,
  step = 0.1,
  onChange,
  onGestureStart,
  onGestureEnd,
  subAction,
}) => {
  const dragRef = useRef<{ startY: number; startVal: number } | null>(null);

  const clampVal = (v: number) => {
    const clamped = Math.max(min, Math.min(max, v));
    if (step > 0) {
      return Math.round(clamped / step) * step;
    }
    return clamped;
  };

  const norm = Math.max(0, Math.min(1, (value - min) / Math.max(1e-6, max - min)));
  const angleDeg = -135 + norm * 270;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startVal: value };
    useDirectorStore.getState().beginUndoBatch();
    onGestureStart?.();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dy = dragRef.current.startY - e.clientY;
    const throwPx = e.shiftKey ? 700 : 145;
    const delta = (dy / throwPx) * (max - min);
    onChange(clampVal(dragRef.current.startVal + delta));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    useDirectorStore.getState().endUndoBatch();
    onGestureEnd?.();
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    const fine = e.shiftKey ? 0.25 : 1;
    const wheelStep = Math.max(step, (max - min) * 0.015) * fine;
    onGestureStart?.();
    onChange(clampVal(value + dir * wheelStep));
    window.setTimeout(() => onGestureEnd?.(), 60);
  };

  const handleDoubleClick = () => {
    onGestureStart?.();
    onChange(clampVal(defaultValue));
    window.setTimeout(() => onGestureEnd?.(), 60);
  };

  return (
    <div className="hw-knob-cell">
      <div className="hw-lcd-box">
        <div className="hw-lcd-label-row">
          <span className="hw-lcd-label" title={label}>
            {label}
          </span>
          {subAction}
        </div>
        <div className="hw-lcd-value">{valueText}</div>
      </div>

      <div
        className="hw-knob-dial"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(2))}
        title={`${label}: drag vertically (Shift = fine, double-click = reset)`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
      >
        <svg className="hw-knob-ring" viewBox="0 0 60 60" aria-hidden="true">
          {Array.from({ length: 11 }).map((_, idx) => {
            const deg = -135 + (idx / 10) * 270;
            const rad = ((deg - 90) * Math.PI) / 180;
            const x1 = 30 + Math.cos(rad) * 25.5;
            const y1 = 30 + Math.sin(rad) * 25.5;
            const x2 = 30 + Math.cos(rad) * 28;
            const y2 = 30 + Math.sin(rad) * 28;
            const lit = idx / 10 <= norm + 0.02;
            return (
              <line
                key={idx}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={lit ? 'rgba(220,216,207,0.72)' : 'rgba(255,255,255,0.16)'}
                strokeWidth="1.3"
                strokeLinecap="round"
              />
            );
          })}
        </svg>
        <div
          className="hw-knob-cap"
          style={{ transform: `rotate(${angleDeg}deg)` }}
        >
          <span className="hw-knob-pointer" />
        </div>
      </div>
    </div>
  );
};
