import type { KeyboardEvent, PointerEvent } from "react";

type ResizeHandleProps = {
  className?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  onPointerPosition: (clientX: number) => void;
  onReset: () => void;
};

export function ResizeHandle({
  className = "",
  label,
  value,
  min,
  max,
  step,
  onChange,
  onPointerPosition,
  onReset,
}: ResizeHandleProps) {
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    onPointerPosition(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    onPointerPosition(event.clientX);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next = value;
    if (event.key === "ArrowLeft") next = Math.max(min, value - step);
    else if (event.key === "ArrowRight") next = Math.min(max, value + step);
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    else return;
    event.preventDefault();
    onChange(next);
  };

  return (
    <div
      className={`resize-handle ${className}`}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      title={`${label}（双击恢复默认）`}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
    />
  );
}
