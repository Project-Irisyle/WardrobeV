import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Copy, Image as ImageIcon, FolderOpen } from 'lucide-react';
import { TATTOO_ZONES, Tattoo, TattooZone } from '../types/cloth';
import { tauriInvoke } from '../lib/tauri';
import { ContextMenuEntry } from './ContextMenu';

interface TattooWorkspaceProps {
  tattoos: Tattoo[];
  hasProject: boolean;
  onRequireProject: () => void;
  onChange: (tattoos: Tattoo[]) => void;
  onLog: (message: string, level?: 'info' | 'warn' | 'error' | 'success') => void;
  onRevealPath?: (path: string) => void;
  onContextMenu?: (x: number, y: number, items: ContextMenuEntry[]) => void;
}

const inputCls = 'bg-[#18181b] border border-[#3f3f46] rounded px-2 py-1 text-white text-[11px] focus:outline-none focus:border-[#3b82f6]';

function useImage(path: string | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!path) return;
    let cancelled = false;
    tauriInvoke<string>('image_data_url', { path })
      .then((u) => !cancelled && setUrl(u))
      .catch(() => !cancelled && setUrl(null));
    return () => {
      cancelled = true;
    };
  }, [path]);
  return url;
}

const Thumb: React.FC<{ path: string }> = ({ path }) => {
  const url = useImage(path);
  return url ? (
    <img src={url} className="w-8 h-8 object-contain bg-[#2a2a2e] rounded" />
  ) : (
    <div className="w-8 h-8 bg-[#2a2a2e] rounded flex items-center justify-center">
      <ImageIcon className="w-3.5 h-3.5 text-[#52525b]" />
    </div>
  );
};

/** UV placement square: the zone's 0-1 texture space; drag the design to move it. */
const Placement: React.FC<{ tattoo: Tattoo; onChange: (patch: Partial<Tattoo>) => void }> = ({ tattoo, onChange }) => {
  const url = useImage(tattoo.image_path);
  const boxRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const moveTo = (e: React.PointerEvent) => {
    const r = boxRef.current!.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    onChange({ uv_pos: [Number(x.toFixed(3)), Number(y.toFixed(3))] });
  };

  return (
    <div
      ref={boxRef}
      onPointerDown={(e) => {
        dragging.current = true;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        moveTo(e);
      }}
      onPointerMove={(e) => dragging.current && moveTo(e)}
      onPointerUp={() => (dragging.current = false)}
      className="relative w-full aspect-square bg-[#141417] border border-[#3f3f46] rounded overflow-hidden cursor-crosshair"
      style={{
        backgroundImage:
          'linear-gradient(#26262b 1px, transparent 1px), linear-gradient(90deg, #26262b 1px, transparent 1px)',
        backgroundSize: '10% 10%',
      }}
    >
      {url && (
        <img
          src={url}
          draggable={false}
          className="absolute pointer-events-none select-none"
          style={{
            left: `${tattoo.uv_pos[0] * 100}%`,
            top: `${tattoo.uv_pos[1] * 100}%`,
            width: `${tattoo.scale[0] * 100}%`,
            height: `${tattoo.scale[1] * 100}%`,
            transform: `translate(-50%, -50%) rotate(${tattoo.rotation}deg)`,
            objectFit: 'fill',
          }}
        />
      )}
      <div className="absolute bottom-1 left-1.5 text-[10px] font-mono text-[#71717a] pointer-events-none">
        {TATTOO_ZONES.find((z) => z.zone === tattoo.zone)?.name} UV · {tattoo.uv_pos[0].toFixed(2)}, {tattoo.uv_pos[1].toFixed(2)}
      </div>
    </div>
  );
};

export const TattooWorkspace: React.FC<TattooWorkspaceProps> = ({
  tattoos,
  hasProject,
  onRequireProject,
  onChange,
  onLog,
  onRevealPath,
  onContextMenu,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(tattoos[0]?.id ?? null);
  const selected = tattoos.find((t) => t.id === selectedId) ?? null;

  const patch = (id: string, p: Partial<Tattoo>) => onChange(tattoos.map((t) => (t.id === id ? { ...t, ...p } : t)));

  const addTattoos = async () => {
    if (!hasProject) {
      onLog('Create or open a WardrobeV project before adding tattoos.', 'warn');
      onRequireProject();
      return;
    }
    try {
      const paths = await tauriInvoke<string[]>('pick_files', { kind: 'image' });
      if (paths.length === 0) return;
      const added: Tattoo[] = paths.map((p, i) => ({
        id: `tat-${Date.now().toString(36)}-${i}`,
        name: p.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''),
        image_path: p,
        zone: 'ZONE_TORSO',
        gender: 'both',
        kind: 'tattoo',
        uv_pos: [0.5, 0.5],
        scale: [0.3, 0.3],
        rotation: 0,
      }));
      onChange([...tattoos, ...added]);
      setSelectedId(added[0].id);
      onLog(`Added ${added.length} tattoo design(s)`, 'success');
    } catch (err) {
      onLog(`Could not add tattoos: ${String(err)}`, 'error');
    }
  };

  const num = (label: string, value: number, onSet: (v: number) => void, min: number, max: number, step: number) => (
    <label className="flex items-center justify-between gap-2">
      <span className="text-[#a1a1aa] w-20">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onSet(parseFloat(e.target.value))} className="flex-1 accent-[#3b82f6]" />
      <span className="font-mono text-[10px] w-10 text-right text-[#d4d4d8]">{value.toFixed(2)}</span>
    </label>
  );

  return (
    <div className="flex-1 flex overflow-hidden text-[12px]">
      <div className="w-72 border-r border-[#333338] flex flex-col bg-[#1b1b1e]">
        <div className="p-2 border-b border-[#2d2d32] flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#71717a] uppercase tracking-wider">Tattoos ({tattoos.length})</span>
          <button onClick={addTattoos} className="flex items-center gap-1 px-2 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[11px]">
            <Plus className="w-3.5 h-3.5" /> Add designs
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {tattoos.length === 0 && (
            <div className="p-3 text-[11px] text-[#71717a] leading-relaxed">
              Add PNG/JPG designs (transparent PNGs work best). They are built into the FiveM or alt:V pack as a tattoo collection
              and appear in the in-game Clothing Inspector.
            </div>
          )}
          {tattoos.map((t) => (
            <div
              key={t.id}
              onClick={() => setSelectedId(t.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setSelectedId(t.id);
                onContextMenu?.(e.clientX, e.clientY, [
                  {
                    label: 'Open File Location',
                    icon: <FolderOpen className="w-3.5 h-3.5" />,
                    onClick: () => onRevealPath?.(t.image_path),
                  },
                  {
                    label: 'Copy File Path',
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onClick: () => navigator.clipboard.writeText(t.image_path),
                  },
                  'separator',
                  {
                    label: 'Duplicate',
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onClick: () => {
                      const copy = { ...t, id: `tat-${Date.now().toString(36)}`, name: `${t.name} copy` };
                      onChange([...tattoos, copy]);
                      setSelectedId(copy.id);
                    },
                  },
                  {
                    label: 'Remove',
                    icon: <Trash2 className="w-3.5 h-3.5" />,
                    danger: true,
                    onClick: () => {
                      onChange(tattoos.filter((x) => x.id !== t.id));
                      if (selectedId === t.id) setSelectedId(null);
                    },
                  },
                ]);
              }}
              className={`flex items-center gap-2 p-1.5 rounded cursor-pointer ${
                t.id === selectedId ? 'bg-[#264f78] text-white' : 'hover:bg-[#25252a] text-[#d4d4d8]'
              }`}
            >
              <Thumb path={t.image_path} />
              <div className="flex-1 min-w-0">
                <div className="truncate">{t.name}</div>
                <div className="text-[10px] text-[#a1a1aa]">
                  {TATTOO_ZONES.find((z) => z.zone === t.zone)?.name} · {t.gender} · {t.kind}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {!selected ? (
          <div className="h-full flex items-center justify-center text-[#71717a]">Select or add a tattoo design.</div>
        ) : (
          <div className="max-w-3xl grid grid-cols-2 gap-5">
            <div className="space-y-2.5 min-w-0">
              <label className="block">
                <span className="text-[11px] text-[#a1a1aa]">Name</span>
                <input value={selected.name} onChange={(e) => patch(selected.id, { name: e.target.value })} className={`${inputCls} w-full mt-0.5`} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[11px] text-[#a1a1aa]">Body zone</span>
                  <select value={selected.zone} onChange={(e) => patch(selected.id, { zone: e.target.value as TattooZone })} className={`${inputCls} w-full mt-0.5`}>
                    {TATTOO_ZONES.map((z) => (
                      <option key={z.zone} value={z.zone}>{z.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] text-[#a1a1aa]">Ped</span>
                  <select value={selected.gender} onChange={(e) => patch(selected.id, { gender: e.target.value as Tattoo['gender'] })} className={`${inputCls} w-full mt-0.5`}>
                    <option value="both">Male and female</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="text-[11px] text-[#a1a1aa]">Type</span>
                <select value={selected.kind} onChange={(e) => patch(selected.id, { kind: e.target.value as Tattoo['kind'] })} className={`${inputCls} w-full mt-0.5`}>
                  <option value="tattoo">Tattoo (on skin)</option>
                  <option value="badge">Badge (on clothing)</option>
                </select>
              </label>
              <div className="space-y-1.5 pt-1">
                {num('Position X', selected.uv_pos[0], (v) => patch(selected.id, { uv_pos: [v, selected.uv_pos[1]] }), 0, 1, 0.005)}
                {num('Position Y', selected.uv_pos[1], (v) => patch(selected.id, { uv_pos: [selected.uv_pos[0], v] }), 0, 1, 0.005)}
                {num('Width', selected.scale[0], (v) => patch(selected.id, { scale: [v, selected.scale[1]] }), 0.02, 1, 0.005)}
                {num('Height', selected.scale[1], (v) => patch(selected.id, { scale: [selected.scale[0], v] }), 0.02, 1, 0.005)}
                {num('Rotation', selected.rotation, (v) => patch(selected.id, { rotation: v }), -180, 180, 1)}
              </div>
              <div className="text-[10px] font-mono text-[#71717a] break-all">{selected.image_path}</div>
              <div className="flex gap-1.5 pt-1">
                <button
                  onClick={() => {
                    const copy = { ...selected, id: `tat-${Date.now().toString(36)}`, name: `${selected.name} copy` };
                    onChange([...tattoos, copy]);
                    setSelectedId(copy.id);
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-[#27272a] hover:bg-[#323238] text-[#d4d4d8] text-[11px]"
                >
                  <Copy className="w-3.5 h-3.5" /> Duplicate
                </button>
                <button
                  onClick={() => {
                    onChange(tattoos.filter((t) => t.id !== selected.id));
                    setSelectedId(null);
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-[#27272a] hover:bg-red-900/60 text-[#d4d4d8] text-[11px]"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <span className="text-[11px] text-[#a1a1aa]">Placement (drag to move)</span>
              <Placement tattoo={selected} onChange={(p) => patch(selected.id, p)} />
              <p className="text-[10px] text-[#71717a] leading-relaxed">
                Position and size are written as the overlay's uvPos and scale within the chosen zone. The square is that zone's
                texture space, not a picture of the body, so check the result in game with the Clothing Inspector and adjust.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
