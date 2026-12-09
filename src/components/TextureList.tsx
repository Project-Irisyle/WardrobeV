import React, { useEffect, useRef, useState } from 'react';
import { ImageOff, Loader2 } from 'lucide-react';
import { ClothTexture } from '../types/cloth';
import { getThumbnail } from '../lib/thumbnails';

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

interface TextureListProps {
  textures: ClothTexture[];
  /** The texture shown on the 3D ped. */
  activeIndex: number;
  onActivate: (index: number) => void;
  onRowContextMenu: (e: React.MouseEvent, index: number) => void;
  onRemove: (index: number) => void;
  /** Path of a texture that is being processed (shows a spinner). */
  busyPath?: string | null;
}

export const TextureList: React.FC<TextureListProps> = ({ textures, activeIndex, onActivate, onRowContextMenu, onRemove, busyPath }) => {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.querySelector(`[data-tex-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (textures.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.max(0, Math.min(textures.length - 1, activeIndex + (e.key === 'ArrowDown' ? 1 : -1)));
      onActivate(next);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      onActivate(e.key === 'Home' ? 0 : textures.length - 1);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      onRemove(activeIndex);
    }
  };

  return (
    <div ref={listRef} tabIndex={0} onKeyDown={onKeyDown} className="flex-1 min-h-0 overflow-y-auto outline-none focus-visible:ring-1 focus-visible:ring-[#3b82f6]/50 rounded">
      {textures.length === 0 && (
        <div className="m-2 text-[11px] text-amber-400/80 italic p-2 bg-[#252015] border border-amber-900/40 rounded">
          No textures yet. Add a .ytd for every colour variant.
        </div>
      )}
      {textures.map((tex, i) => {
        const active = i === activeIndex;
        return (
          <div
            key={tex.file.path}
            data-tex-index={i}
            onClick={() => onActivate(i)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onActivate(i);
              onRowContextMenu(e, i);
            }}
            className={`flex items-center gap-2 px-2 py-1 border-b border-[#232327] cursor-pointer ${
              active ? 'bg-[#1d3557]/70' : 'hover:bg-[#232328]'
            }`}
          >
            <Thumb tex={tex} />
            <span
              className={`w-5 text-center rounded font-mono text-[11px] font-semibold ${
                active ? 'bg-[#3b82f6] text-white' : 'bg-[#27272a] text-[#a1a1aa]'
              }`}
            >
              {tex.texture_letter}
            </span>
            <div className="flex-1 min-w-0">
              <div className="truncate font-mono text-[11px] text-[#e4e4e7]" title={tex.file.path}>
                {tex.file.filename}
              </div>
              {tex.source_path && <div className="text-[10px] text-emerald-400/80">Optimised copy</div>}
            </div>
            {busyPath === tex.file.path && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#60a5fa]" />}
            <span className={`font-mono text-[10px] shrink-0 ${tex.file.is_oversized ? 'text-amber-400 font-semibold' : 'text-[#71717a]'}`}>
              {formatSize(tex.file.size_bytes)}
            </span>
          </div>
        );
      })}
    </div>
  );
};
