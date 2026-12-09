import React, { useCallback, useEffect, useRef, useState } from 'react';

const STORAGE_PREFIX = 'ocs.pane.';

/**
 * A panel size in pixels that the user can drag, clamped to [min, max] and
 * remembered between sessions under `key`.
 */
export function usePaneSize(key: string, initial: number, min: number, max: number) {
  const clamp = useCallback((v: number) => Math.round(Math.min(max, Math.max(min, v))), [min, max]);
  const [size, setSize] = useState(() => {
    const saved = Number(localStorage.getItem(STORAGE_PREFIX + key));
    return Number.isFinite(saved) && saved > 0 ? clamp(saved) : initial;
  });

  useEffect(() => {
    localStorage.setItem(STORAGE_PREFIX + key, String(size));
  }, [key, size]);

  return {
    size,
    setSize: (v: number) => setSize(clamp(v)),
    reset: () => setSize(initial),
  };
}

interface ResizeHandleProps {
  /** 'x' drags left/right (between columns), 'y' drags up/down (between rows). */
  axis: 'x' | 'y';
  /** Current size of the panel this handle resizes. */
  size: number;
  onResize: (size: number) => void;
  onReset?: () => void;
  /** +1 when dragging right/down grows the panel, -1 when it shrinks it. */
  direction?: 1 | -1;
}

/** Thin draggable divider. Double-click resets the panel to its default size. */
export const ResizeHandle: React.FC<ResizeHandleProps> = ({ axis, size, onResize, onReset, direction = 1 }) => {
  const start = useRef<{ pos: number; size: number } | null>(null);
  const [active, setActive] = useState(false);

  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { pos: axis === 'x' ? e.clientX : e.clientY, size };
    setActive(true);
    document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize';
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const delta = (axis === 'x' ? e.clientX : e.clientY) - start.current.pos;
    onResize(start.current.size + delta * direction);
  };
  const end = () => {
    start.current = null;
    setActive(false);
    document.body.style.cursor = '';
  };

  return (
    <div
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      title="Drag to resize, double-click to reset"
      className={`shrink-0 relative z-10 group ${axis === 'x' ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'}`}
    >
      <div
        className={`absolute transition-colors ${
          axis === 'x' ? 'inset-y-0 left-0 w-px group-hover:w-1' : 'inset-x-0 top-0 h-px group-hover:h-1'
        } ${active ? 'bg-[#3b82f6]' : 'bg-[#333338] group-hover:bg-[#3b82f6]/70'}`}
        style={active ? (axis === 'x' ? { width: 4 } : { height: 4 }) : undefined}
      />
    </div>
  );
};
