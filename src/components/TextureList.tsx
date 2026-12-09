import React, { useEffect, useRef, useState } from 'react';
import { ImageOff, Loader2 } from 'lucide-react';
import { ClothTexture } from '../types/cloth';
import { getThumbnail } from '../lib/thumbnails';
import { useFileDrag } from '../lib/fileDrop';
import { ImportProgress, LAYERED_FILE, isTextureFile } from '../lib/fixes';

export const formatSize = (bytes: number) => {
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${mb.toFixed(2)} MB`;
};

const Thumb: React.FC<{ tex: ClothTexture }> = ({ tex }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setSrc(null);
    setFailed(false);
    getThumbnail(tex.file.path, tex.file.size_bytes)
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [tex.file.path, tex.file.size_bytes]);
  return (
    <div className="w-9 h-9 shrink-0 rounded bg-[#0f0f11] border border-[#2d2d32] overflow-hidden flex items-center justify-center">
      {src ? (
        <img src={src} alt="" className="w-full h-full object-cover" draggable={false} />
      ) : failed ? (
        <ImageOff className="w-3.5 h-3.5 text-[#52525b]" />
      ) : (
        <Loader2 className="w-3.5 h-3.5 text-[#52525b] animate-spin" />
      )}
    </div>
  );
};

/** What dropping files from Explorer on the list (or on one of its rows) does. */
export type TextureDrop = { kind: 'replace' | 'link' | 'preview' | 'add'; label: string; paths: string[] };

export function textureDropAction(paths: string[], row: ClothTexture | null): TextureDrop | null {
  const textures = paths.filter(isTextureFile);
  const layered = paths.filter((p) => LAYERED_FILE.test(p));
  const letter = row?.texture_letter.toUpperCase();
  if (row && paths.length === 1 && textures.length === 1) return { kind: 'replace', label: `Replace ${letter}`, paths: textures };
  if (row && paths.length === 1 && layered.length === 1) return { kind: 'link', label: `Link as source of ${letter}`, paths: layered };
  // A PSD / PDN dropped beside the rows is shown on the 3D ped, linked to no texture.
  if (!row && paths.length === 1 && layered.length === 1) return { kind: 'preview', label: 'Preview on the 3D ped', paths: layered };
  if (textures.length > 0)
    return { kind: 'add', label: `Add ${textures.length} texture${textures.length > 1 ? 's' : ''}`, paths: textures };
  return null;
}

interface TextureListProps {
  textures: ClothTexture[];
  /** The texture shown on the 3D ped (the last one clicked). */
  activeIndex: number;
  /** Selected rows, by index. */
  selected: Set<number>;
  onSelect: (selected: Set<number>, active: number) => void;
  /** Move the selected rows so they start at insertion point `insertAt` (0..length). */
  onMoveSelected: (insertAt: number) => void;
  onRowContextMenu: (e: React.MouseEvent, index: number) => void;
  onRemoveSelected: () => void;
  /** Row being renamed in place (F2, double-click or the context menu), or null. */
  renamingIndex: number | null;
  onRenameStart: (index: number) => void;
  /** New name, or null to cancel; an empty name clears the label. */
  onRenameEnd: (index: number, label: string | null) => void;
  /** Path of a texture that is being processed (shows a spinner). */
  busyPath?: string | null;
  /** Files dropped from Explorer; `index` is the row they were dropped on, if any. */
  onDropFiles?: (drop: TextureDrop, index: number | null) => void;
  /** Images being converted to .ytd files, or null. */
  importing?: ImportProgress | null;
  /** Right-click on the list outside the rows. */
  onBackgroundContextMenu?: (e: React.MouseEvent) => void;
  /** How many linked copies a texture has in the project (itself included). */
  linkCount?: (tex: ClothTexture) => number;
}

const RenameInput: React.FC<{ initial: string; placeholder: string; onDone: (v: string | null) => void }> = ({ initial, placeholder, onDone }) => {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      autoFocus
      value={value}
      placeholder={placeholder}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setValue(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(value);
        else if (e.key === 'Escape') finish(null);
      }}
      onBlur={() => finish(value)}
      className="w-full bg-[#0f0f11] border border-[#3b82f6] rounded px-1.5 py-0.5 text-[11px] text-white outline-none"
    />
  );
};

const range = (a: number, b: number) => {
  const out = new Set<number>();
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i);
  return out;
};

export const TextureList: React.FC<TextureListProps> = ({
  textures,
  activeIndex,
  selected,
  onSelect,
  onMoveSelected,
  onRowContextMenu,
  onRemoveSelected,
  renamingIndex,
  onRenameStart,
  onRenameEnd,
  busyPath,
  onDropFiles,
  importing,
  onBackgroundContextMenu,
  linkCount,
}) => {
  const listRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef(activeIndex);
  // Pointer drag: starts after the pointer moved a few pixels with the button down.
  const dragRef = useRef<{ index: number; x: number; y: number; dragging: boolean } | null>(null);
  const lastClickRef = useRef<{ index: number; at: number } | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  // Files dragged from Explorer over the list: the row under the cursor and what a drop does.
  const [fileDrop, setFileDrop] = useState<{ index: number | null; action: TextureDrop } | null>(null);

  useFileDrag((drag) => {
    if (!onDropFiles) return;
    if (drag.type === 'leave') return setFileDrop(null);
    const el = document.elementFromPoint(drag.x, drag.y);
    const inside = el && listRef.current?.contains(el);
    const rowEl = inside ? el.closest<HTMLElement>('[data-tex-index]') : null;
    const index = rowEl ? Number(rowEl.dataset.texIndex) : null;
    const action = inside ? textureDropAction(drag.paths, index === null ? null : textures[index] ?? null) : null;
    if (drag.type === 'drop') {
      setFileDrop(null);
      if (action) onDropFiles(action, action.kind === 'add' ? null : index);
      return;
    }
    setFileDrop((prev) =>
      !action ? null : prev && prev.index === index && prev.action.label === action.label ? prev : { index, action }
    );
  });

  useEffect(() => {
    listRef.current?.querySelector(`[data-tex-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const pick = (i: number, ctrl: boolean, shift: boolean) => {
    if (shift) {
      const next = range(anchorRef.current, i);
      if (ctrl) selected.forEach((s) => next.add(s));
      onSelect(next, i);
      return;
    }
    anchorRef.current = i;
    if (ctrl) {
      const next = new Set(selected);
      if (next.has(i) && next.size > 1) next.delete(i);
      else next.add(i);
      onSelect(next, next.has(i) ? i : [...next][0]);
      return;
    }
    onSelect(new Set([i]), i);
  };

  /** Insertion point (0..length) for a pointer at `y`, from the row midpoints. */
  const insertionAt = (y: number) => {
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-tex-index]') ?? [];
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      if (y < r.top + r.height / 2) return Number(row.dataset.texIndex);
    }
    return textures.length;
  };

  const onPointerDown = (e: React.PointerEvent, i: number) => {
    if (e.button !== 0) return;
    listRef.current?.focus();
    dragRef.current = { index: i, x: e.clientX, y: e.clientY, dragging: false };
    // Pressing an unselected row selects it, so dragging it moves just that row.
    if (!selected.has(i) && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      anchorRef.current = i;
      onSelect(new Set([i]), i);
    }
    listRef.current?.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.dragging && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) d.dragging = true;
    if (d.dragging) {
      setDropAt(insertionAt(e.clientY));
      // Scroll while dragging near the edges.
      const box = listRef.current!.getBoundingClientRect();
      if (e.clientY < box.top + 16) listRef.current!.scrollTop -= 8;
      else if (e.clientY > box.bottom - 16) listRef.current!.scrollTop += 8;
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (listRef.current?.hasPointerCapture(e.pointerId)) listRef.current.releasePointerCapture(e.pointerId);
    if (!d) return;
    if (d.dragging) {
      const at = insertionAt(e.clientY);
      setDropAt(null);
      onMoveSelected(at);
    } else {
      const mod = e.ctrlKey || e.metaKey || e.shiftKey;
      const last = lastClickRef.current;
      const double = !mod && last?.index === d.index && performance.now() - last.at < 400;
      lastClickRef.current = double ? null : { index: d.index, at: performance.now() };
      pick(d.index, e.ctrlKey || e.metaKey, e.shiftKey);
      if (double) onRenameStart(d.index);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (textures.length === 0) return;
    const go = (i: number) => {
      const next = Math.max(0, Math.min(textures.length - 1, i));
      if (e.shiftKey) onSelect(range(anchorRef.current, next), next);
      else {
        anchorRef.current = next;
        onSelect(new Set([next]), next);
      }
    };
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      go(activeIndex + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      go(e.key === 'Home' ? 0 : textures.length - 1);
    } else if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onSelect(range(0, textures.length - 1), activeIndex);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      onRemoveSelected();
    } else if (e.key === 'F2') {
      e.preventDefault();
      onRenameStart(activeIndex);
    }
  };

  return (
    <div
      ref={listRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragRef.current = null;
        setDropAt(null);
      }}
      onContextMenu={(e) => {
        if (!onBackgroundContextMenu) return;
        e.preventDefault();
        onBackgroundContextMenu(e);
      }}
      className="relative flex-1 min-h-0 overflow-y-auto outline-none focus-visible:ring-1 focus-visible:ring-[#3b82f6]/50 rounded"
    >
      {textures.length === 0 && (
        <div className="m-2 text-[11px] text-amber-400/80 italic p-2 bg-[#252015] border border-amber-900/40 rounded">
          No textures yet. Add a .ytd or image (.png, .dds...) for every colour variant, or drop the files here.
        </div>
      )}
      {textures.map((tex, i) => {
        const active = i === activeIndex;
        const isSelected = selected.has(i);
        return (
          <div
            key={tex.file.path}
            data-tex-index={i}
            onPointerDown={(e) => onPointerDown(e, i)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              // Right-click keeps a multi-selection that contains the row.
              if (!isSelected) {
                anchorRef.current = i;
                onSelect(new Set([i]), i);
              }
              onRowContextMenu(e, i);
            }}
            className={`relative flex items-center gap-2 px-2 py-1 border-b border-[#232327] cursor-pointer ${
              isSelected ? 'bg-[#1d3557]/70' : 'hover:bg-[#232328]'
            } ${active && isSelected ? 'shadow-[inset_2px_0_0_#3b82f6]' : ''} ${
              fileDrop?.index === i && fileDrop.action.kind !== 'add' ? 'outline outline-2 -outline-offset-2 outline-[#3b82f6] bg-[#1d3557]/40' : ''
            }`}
          >
            {fileDrop?.index === i && fileDrop.action.kind !== 'add' && (
              <span className="absolute right-2 top-1/2 -translate-y-1/2 z-10 px-1.5 py-0.5 rounded bg-[#3b82f6] text-white text-[10px] font-semibold pointer-events-none">
                {fileDrop.action.label}
              </span>
            )}
            {dropAt === i && <div className="absolute left-0 right-0 -top-px h-0.5 bg-[#3b82f6] pointer-events-none" />}
            {dropAt === textures.length && i === textures.length - 1 && (
              <div className="absolute left-0 right-0 -bottom-px h-0.5 bg-[#3b82f6] pointer-events-none" />
            )}
            <Thumb tex={tex} />
            <span
              className={`w-5 text-center rounded font-mono text-[11px] font-semibold ${
                isSelected ? 'bg-[#3b82f6] text-white' : 'bg-[#27272a] text-[#a1a1aa]'
              }`}
            >
              {tex.texture_letter}
            </span>
            <div className="flex-1 min-w-0">
              {renamingIndex === i ? (
                <RenameInput
                  initial={tex.label ?? ''}
                  placeholder={tex.file.filename}
                  onDone={(v) => {
                    onRenameEnd(i, v);
                    listRef.current?.focus();
                  }}
                />
              ) : tex.label ? (
                <>
                  <div className="truncate text-[11px] text-[#f4f4f5]" title={tex.file.path}>
                    {tex.label}
                  </div>
                  <div className="truncate font-mono text-[10px] text-[#71717a]">{tex.file.filename}</div>
                </>
              ) : (
                <div className="truncate font-mono text-[11px] text-[#e4e4e7]" title={tex.file.path}>
                  {tex.file.filename}
                </div>
              )}
              {(tex.source_path || tex.live_source) && (
                <div className="flex gap-2 text-[10px]">
                  {tex.live_source && (
                    <span className="text-sky-400 truncate" title={tex.live_source}>
                      Source: {tex.live_source.split(/[\\/]/).pop()}
                    </span>
                  )}
                  {tex.source_path && <span className="text-emerald-400/80 shrink-0">{tex.live_source ? 'Baked' : 'Optimised copy'}</span>}
                </div>
              )}
              {tex.reserved && <div className="text-[10px] italic text-[#8b8b93]">Dummy texture (placeholder)</div>}
              {(linkCount?.(tex) ?? 0) > 1 && (
                <div className="text-[10px] text-violet-300" title="Linked copies: a change to one applies to all of them">
                  Linked · {linkCount!(tex)} copies
                </div>
              )}
            </div>
            {busyPath === tex.file.path && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#60a5fa]" />}
            <span className={`font-mono text-[10px] shrink-0 ${tex.file.is_oversized ? 'text-amber-400 font-semibold' : 'text-[#71717a]'}`}>
              {formatSize(tex.file.size_bytes)}
            </span>
          </div>
        );
      })}
      {importing && (
        <div className="sticky bottom-0 z-10 m-1 px-2 py-1.5 rounded border border-[#3b82f6]/60 bg-[#18233a]/95 text-[11px] text-[#e4e4e7] pointer-events-none">
          <div className="flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-[#60a5fa]" />
            <span className="truncate">
              Importing <span className="font-mono">{importing.name}</span>
            </span>
            {importing.total > 1 && (
              <span className="ml-auto shrink-0 text-[#a1a1aa]">
                {importing.done + 1} of {importing.total}
              </span>
            )}
          </div>
          {importing.total > 1 && (
            <div className="mt-1 h-1 rounded bg-[#27272a] overflow-hidden">
              <div className="h-full bg-[#3b82f6] transition-[width]" style={{ width: `${(importing.done / importing.total) * 100}%` }} />
            </div>
          )}
        </div>
      )}
      {fileDrop && (fileDrop.action.kind === 'add' || fileDrop.action.kind === 'preview') && (
        <div className="sticky bottom-0 m-1 px-2 py-1.5 rounded border border-dashed border-[#3b82f6] bg-[#1d3557]/90 text-center text-[11px] text-white pointer-events-none">
          {fileDrop.action.label}
        </div>
      )}
    </div>
  );
};
