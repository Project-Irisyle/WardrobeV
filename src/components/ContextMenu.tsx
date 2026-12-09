import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface ContextMenuItem {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}

export type ContextMenuEntry = ContextMenuItem | 'separator';

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuEntry[];
}

export const ContextMenu: React.FC<{ menu: ContextMenuState | null; onClose: () => void }> = ({ menu, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const x = Math.min(menu.x, window.innerWidth - rect.width - 8);
    const y = Math.min(menu.y, window.innerHeight - rect.height - 8);
    setPos({ x: Math.max(8, x), y: Math.max(8, y) });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('contextmenu', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('contextmenu', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  return (
    <div
      ref={ref}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-[70] min-w-[210px] bg-[#252528] border border-[#3f3f46] rounded shadow-2xl py-1 text-[12px] text-[#e4e4e7] select-none"
    >
      {menu.items.map((entry, i) =>
        entry === 'separator' ? (
          <div key={`sep-${i}`} className="border-t border-[#3a3a40] my-1" />
        ) : (
          <button
            key={`${entry.label}-${i}`}
            disabled={entry.disabled}
            onClick={() => {
              if (entry.disabled) return;
              onClose();
              entry.onClick();
            }}
            className={`w-full text-left px-3 py-1.5 flex items-center gap-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              entry.danger
                ? 'text-red-300 hover:bg-red-600 hover:text-white'
                : 'hover:bg-[#3b82f6] hover:text-white'
            }`}
          >
            {entry.icon && <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 opacity-85">{entry.icon}</span>}
            <span className="truncate">{entry.label}</span>
          </button>
        )
      )}
    </div>
  );
};
