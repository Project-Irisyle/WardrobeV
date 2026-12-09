import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BlendMode,
  ClothItem,
  ClothTexture,
  GeneratedTexture,
  ImageLayer,
  ShapeLayer,
  StudioDoc,
  StudioLayer,
  TextLayer,
} from '../types/cloth';
import { tauriInvoke } from '../lib/tauri';
import { PedViewport } from './PedViewport';
import {
  X,
  Image as ImageIcon,
  Type,
  Square,
  Circle,
  Eye,
  EyeOff,
  ChevronUp,
  ChevronDown,
  Copy,
  Trash2,
  Undo2,
  Redo2,
  Save,
  Loader2,
} from 'lucide-react';

interface TextureStudioProps {
  item: ClothItem;
  textureIndex: number;
  projectDir?: string | null;
  textureFormat?: string;
  onClose: () => void;
  onSave: (texture: ClothTexture) => void;
}

const FONTS = ['Arial', 'Impact', 'Verdana', 'Georgia', 'Trebuchet MS', 'Courier New', 'Times New Roman'];
const BLENDS: { v: BlendMode; label: string }[] = [
  { v: 'source-over', label: 'Normal' },
  { v: 'multiply', label: 'Multiply' },
  { v: 'screen', label: 'Screen' },
  { v: 'overlay', label: 'Overlay' },
];

let idCounter = 0;
const newId = () => `layer-${Date.now().toString(36)}-${++idCounter}`;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = src;
  });
}

/** Size of a layer before scale, in texture pixels (for hit-testing and selection boxes). */
function layerSize(layer: StudioLayer, ctx: CanvasRenderingContext2D): [number, number] {
  if (layer.type === 'text') {
    ctx.font = `${layer.bold ? 'bold ' : ''}${layer.size}px "${layer.font}"`;
    return [ctx.measureText(layer.text).width + layer.outlineWidth * 2, layer.size * 1.2];
  }
  return [layer.width, layer.height];
}

function drawLayer(ctx: CanvasRenderingContext2D, layer: StudioLayer, images: Map<string, HTMLImageElement>) {
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  ctx.globalCompositeOperation = layer.blend;
  ctx.translate(layer.x, layer.y);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.scale(layer.scale, layer.scale);

  if (layer.type === 'image') {
    const img = images.get(layer.id);
    if (img) ctx.drawImage(img, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
  } else if (layer.type === 'text') {
    ctx.font = `${layer.bold ? 'bold ' : ''}${layer.size}px "${layer.font}"`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (layer.outlineWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = layer.outlineWidth * 2;
      ctx.strokeStyle = layer.outlineColor;
      ctx.strokeText(layer.text, 0, 0);
    }
    ctx.fillStyle = layer.color;
    ctx.fillText(layer.text, 0, 0);
  } else {
    const { width: w, height: h } = layer;
    ctx.beginPath();
    if (layer.shape === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
    else ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(layer.radius, w / 2, h / 2));
    ctx.fillStyle = layer.fill;
    ctx.fill();
    if (layer.strokeWidth > 0) {
      ctx.lineWidth = layer.strokeWidth;
      ctx.strokeStyle = layer.stroke;
      ctx.stroke();
    }
  }
  ctx.restore();
}

export const TextureStudio: React.FC<TextureStudioProps> = ({
  item,
  textureIndex,
  projectDir = null,
  textureFormat = 'bc7',
  onClose,
  onSave,
}) => {
  const texture = item.textures[textureIndex];
  const basePath = texture.studio_doc?.base_path ?? texture.source_path ?? texture.file.path;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLImageElement | null>(null);
  const imagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const [size, setSize] = useState<[number, number] | null>(null);
  const [layers, setLayers] = useState<StudioLayer[]>(texture.studio_doc?.layers ?? []);
  const [history, setHistory] = useState<{ past: StudioLayer[][]; future: StudioLayer[][] }>({ past: [], future: [] });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [imagesReady, setImagesReady] = useState(0);
  const dragRef = useRef<{ id: string; startX: number; startY: number; layerX: number; layerY: number; before: StudioLayer[]; moved: boolean } | null>(null);

  const selected = layers.find((l) => l.id === selectedId) ?? null;

  // Load the base texture once.
  useEffect(() => {
    (async () => {
      try {
        const url = await tauriInvoke<string>('image_data_url', { path: basePath });
        const img = await loadImage(url);
        baseRef.current = img;
        setSize([img.naturalWidth, img.naturalHeight]);
      } catch (err) {
        setError(`Could not open the base texture: ${String(err)}`);
      }
    })();
  }, [basePath]);

  // Decode image layers (data URLs stored in the doc).
  useEffect(() => {
    let cancelled = false;
    layers.forEach((l) => {
      if (l.type === 'image' && !imagesRef.current.has(l.id)) {
        loadImage(l.src).then((img) => {
          if (cancelled) return;
          imagesRef.current.set(l.id, img);
          setImagesReady((n) => n + 1);
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [layers]);

  const render = useCallback(
    (withSelection: boolean) => {
      const canvas = canvasRef.current;
      if (!canvas || !baseRef.current || !size) return;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, size[0], size[1]);
      ctx.drawImage(baseRef.current, 0, 0, size[0], size[1]);
      for (const l of layers) if (l.visible) drawLayer(ctx, l, imagesRef.current);
      if (withSelection && selected) {
        const [w, h] = layerSize(selected, ctx);
        ctx.save();
        ctx.translate(selected.x, selected.y);
        ctx.rotate((selected.rotation * Math.PI) / 180);
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = Math.max(2, size[0] / 400);
        ctx.setLineDash([8, 6]);
        ctx.strokeRect((-w * selected.scale) / 2, (-h * selected.scale) / 2, w * selected.scale, h * selected.scale);
        ctx.restore();
      }
    },
    [layers, selected, size, imagesReady]
  );

  useEffect(() => render(true), [render]);

  // Live 3D preview, throttled (encoding a 2K canvas takes a moment).
  useEffect(() => {
    if (!size) return;
    const t = setTimeout(() => {
      render(false);
      setPreview(canvasRef.current?.toDataURL('image/png') ?? null);
      render(true);
    }, 350);
    return () => clearTimeout(t);
  }, [layers, size, imagesReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Editing with undo

  const commit = useCallback((next: StudioLayer[], before?: StudioLayer[]) => {
    setHistory((h) => ({ past: [...h.past.slice(-49), before ?? layers], future: [] }));
    setLayers(next);
  }, [layers]);

  const undo = useCallback(() => {
    if (history.past.length === 0) return;
    const prev = history.past[history.past.length - 1];
    setHistory((h) => ({ past: h.past.slice(0, -1), future: [layers, ...h.future] }));
    setLayers(prev);
  }, [history.past, layers]);

  const redo = useCallback(() => {
    if (history.future.length === 0) return;
    const next = history.future[0];
    setHistory((h) => ({ past: [...h.past, layers], future: h.future.slice(1) }));
    setLayers(next);
  }, [history.future, layers]);

  const patch = (id: string, p: Partial<StudioLayer>) =>
    commit(layers.map((l) => (l.id === id ? ({ ...l, ...p } as StudioLayer) : l)));

  const keyHandlersRef = useRef({ undo, redo, commit, layers, selectedId });
  keyHandlersRef.current = { undo, redo, commit, layers, selectedId };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const h = keyHandlersRef.current;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? h.redo() : h.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        h.redo();
      } else if (e.key === 'Delete' && h.selectedId && !(e.target instanceof HTMLInputElement)) {
        h.commit(h.layers.filter((l) => l.id !== h.selectedId));
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const base = (name: string): Omit<StudioLayer, 'type'> & Record<string, unknown> => ({
    id: newId(),
    name,
    visible: true,
    opacity: 1,
    blend: 'source-over' as BlendMode,
    x: (size?.[0] ?? 1024) / 2,
    y: (size?.[1] ?? 1024) / 2,
    rotation: 0,
    scale: 1,
  });
  const add = (layer: StudioLayer) => {
    commit([...layers, layer]);
    setSelectedId(layer.id);
  };

  const addImage = async () => {
    try {
      const [path] = await tauriInvoke<string[]>('pick_files', { kind: 'image' });
      if (!path) return;
      const src = await tauriInvoke<string>('image_data_url', { path });
      const img = await loadImage(src);
      const fit = Math.min(1, ((size?.[0] ?? 1024) * 0.4) / img.naturalWidth);
      const layer: ImageLayer = {
        ...(base(path.split(/[\\/]/).pop() ?? 'Image') as Omit<ImageLayer, 'type' | 'src' | 'width' | 'height'>),
        type: 'image',
        src,
        width: img.naturalWidth,
        height: img.naturalHeight,
        scale: fit,
      };
      imagesRef.current.set(layer.id, img);
      add(layer);
    } catch (err) {
      setError(String(err));
    }
  };
  const addText = () =>
    add({
      ...(base('Text') as Omit<TextLayer, 'type'>),
      type: 'text',
      text: 'TEXT',
      font: 'Impact',
      size: Math.round((size?.[1] ?? 1024) / 12),
      color: '#ffffff',
      bold: false,
      outlineColor: '#000000',
      outlineWidth: 3,
    } as TextLayer);
  const addShape = (shape: 'rect' | 'ellipse') =>
    add({
      ...(base(shape === 'rect' ? 'Patch' : 'Round patch') as Omit<ShapeLayer, 'type'>),
      type: 'shape',
      shape,
      width: (size?.[0] ?? 1024) / 6,
      height: (size?.[0] ?? 1024) / 6,
      fill: '#1f2937',
      stroke: '#e5e7eb',
      strokeWidth: 4,
      radius: 12,
    } as ShapeLayer);

  // ---- Canvas interaction: click to select, drag to move, wheel to scale

  const toTexture = (e: React.PointerEvent | React.WheelEvent): [number, number] => {
    const canvas = canvasRef.current!;
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * canvas.height];
  };
  const hitTest = (x: number, y: number) => {
    const ctx = canvasRef.current!.getContext('2d')!;
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      if (!l.visible) continue;
      const [w, h] = layerSize(l, ctx);
      const a = (-l.rotation * Math.PI) / 180;
      const dx = x - l.x;
      const dy = y - l.y;
      const lx = (dx * Math.cos(a) - dy * Math.sin(a)) / l.scale;
      const ly = (dx * Math.sin(a) + dy * Math.cos(a)) / l.scale;
      if (Math.abs(lx) <= w / 2 && Math.abs(ly) <= h / 2) return l;
    }
    return null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const [x, y] = toTexture(e);
    const hit = hitTest(x, y);
    setSelectedId(hit?.id ?? null);
    if (hit) {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      dragRef.current = { id: hit.id, startX: x, startY: y, layerX: hit.x, layerY: hit.y, before: layers, moved: false };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const [x, y] = toTexture(e);
    if (Math.abs(x - d.startX) > 0.5 || Math.abs(y - d.startY) > 0.5) d.moved = true;
    setLayers((ls) => ls.map((l) => (l.id === d.id ? { ...l, x: d.layerX + x - d.startX, y: d.layerY + y - d.startY } : l)));
  };
  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d && d.moved) setHistory((h) => ({ past: [...h.past.slice(-49), d.before], future: [] }));
  };
  const onWheel = (e: React.WheelEvent) => {
    if (!selected) return;
    const factor = e.deltaY < 0 ? 1.05 : 1 / 1.05;
    patch(selected.id, { scale: Math.max(0.02, Math.min(20, selected.scale * factor)) });
  };

  const moveLayer = (id: string, dir: -1 | 1) => {
    const i = layers.findIndex((l) => l.id === id);
    const j = i + dir;
    if (j < 0 || j >= layers.length) return;
    const next = [...layers];
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  };

  const save = async () => {
    if (!canvasRef.current) return;
    setSaving(true);
    setError(null);
    try {
      render(false);
      const png = canvasRef.current.toDataURL('image/png');
      render(true);
      const gen = await tauriInvoke<GeneratedTexture>('save_studio_texture', {
        pngDataUrl: png,
        originalPath: basePath,
        format: textureFormat,
        projectDir,
      });
      const doc: StudioDoc = { base_path: basePath, layers };
      onSave({
        ...texture,
        source_path: basePath,
        studio_doc: doc,
        file: { ...texture.file, path: gen.path, size_bytes: gen.size_bytes, is_oversized: gen.size_bytes > 16 * 1024 * 1024 },
      });
    } catch (err) {
      setError(`Save failed: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const num = (label: string, value: number, onChange: (v: number) => void, min: number, max: number, step = 1) => (
    <label className="flex items-center justify-between gap-2">
      <span className="text-[#a1a1aa]">{label}</span>
      <div className="flex items-center gap-1.5">
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} className="w-24 accent-[#3b82f6]" />
        <span className="font-mono text-[10px] w-10 text-right">{step < 1 ? value.toFixed(2) : Math.round(value)}</span>
      </div>
    </label>
  );
  const color = (label: string, value: string, onChange: (v: string) => void) => (
    <label className="flex items-center justify-between gap-2">
      <span className="text-[#a1a1aa]">{label}</span>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="w-10 h-5 bg-transparent" />
    </label>
  );
  const toolBtn = 'flex items-center gap-1 px-2 py-1 rounded bg-[#27272a] hover:bg-[#323238] text-[#d4d4d8] text-[11px] disabled:opacity-40';

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#1b1b1e] border border-[#3f3f46] rounded-lg w-full h-full max-w-[1500px] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-4 py-2 border-b border-[#2d2d32] flex items-center justify-between">
          <div>
            <span className="font-semibold text-white text-[13px]">Texture Studio</span>
            <span className="ml-3 font-mono text-[11px] text-[#71717a]">
              {texture.file.filename} {size ? `· ${size[0]}x${size[1]}` : ''}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button className={toolBtn} onClick={undo} disabled={history.past.length === 0} title="Undo (Ctrl+Z)">
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button className={toolBtn} onClick={redo} disabled={history.future.length === 0} title="Redo (Ctrl+Y)">
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={save}
              disabled={saving || !size}
              className="flex items-center gap-1.5 px-3 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[11px] font-medium disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Save to texture
            </button>
            <button onClick={onClose} className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31]" title="Close without saving">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {error && <div className="px-4 py-1.5 text-[11px] text-red-300 bg-[#2a1a1c] border-b border-red-900/60">{error}</div>}

        <div className="flex-1 flex overflow-hidden">
          {/* Layers */}
          <div className="w-56 border-r border-[#2d2d32] flex flex-col">
            <div className="p-2 grid grid-cols-2 gap-1 border-b border-[#2d2d32]">
              <button className={toolBtn} onClick={addImage} disabled={!size}>
                <ImageIcon className="w-3.5 h-3.5" /> Image
              </button>
              <button className={toolBtn} onClick={addText} disabled={!size}>
                <Type className="w-3.5 h-3.5" /> Text
              </button>
              <button className={toolBtn} onClick={() => addShape('rect')} disabled={!size}>
                <Square className="w-3.5 h-3.5" /> Patch
              </button>
              <button className={toolBtn} onClick={() => addShape('ellipse')} disabled={!size}>
                <Circle className="w-3.5 h-3.5" /> Round
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
              {layers.length === 0 && <div className="text-[11px] text-[#71717a] p-2">Add images, text or patches on top of the texture.</div>}
              {[...layers].reverse().map((l) => (
                <div
                  key={l.id}
                  onClick={() => setSelectedId(l.id)}
                  className={`flex items-center gap-1 px-1.5 py-1 rounded cursor-pointer ${
                    l.id === selectedId ? 'bg-[#264f78] text-white' : 'hover:bg-[#25252a] text-[#d4d4d8]'
                  }`}
                >
                  <button onClick={(e) => { e.stopPropagation(); patch(l.id, { visible: !l.visible }); }} className="text-[#a1a1aa] hover:text-white">
                    {l.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  </button>
                  <span className="flex-1 truncate text-[11px]">{l.type === 'text' ? `"${l.text}"` : l.name}</span>
                  <button onClick={(e) => { e.stopPropagation(); moveLayer(l.id, 1); }} className="text-[#a1a1aa] hover:text-white" title="Bring forward">
                    <ChevronUp className="w-3 h-3" />
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); moveLayer(l.id, -1); }} className="text-[#a1a1aa] hover:text-white" title="Send backward">
                    <ChevronDown className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
            <div className="p-2 text-[10px] text-[#71717a] border-t border-[#2d2d32]">
              Click to select, drag to move, scroll to scale. Delete removes the selected layer.
            </div>
          </div>

          {/* Canvas */}
          <div className="flex-1 flex items-center justify-center bg-[repeating-conic-gradient(#202024_0%_25%,#18181b_0%_50%)] [background-size:24px_24px] overflow-hidden p-4">
            {!size && !error && <Loader2 className="w-6 h-6 animate-spin text-[#3b82f6]" />}
            {size && (
              <canvas
                ref={canvasRef}
                width={size[0]}
                height={size[1]}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onWheel={onWheel}
                className="max-w-full max-h-full shadow-xl cursor-crosshair"
                style={{ aspectRatio: `${size[0]} / ${size[1]}` }}
              />
            )}
          </div>

          {/* Properties + 3D */}
          <div className="w-80 border-l border-[#2d2d32] flex flex-col">
            <div className="p-3 space-y-2 overflow-y-auto text-[11px] border-b border-[#2d2d32] max-h-[50%]">
              {!selected && <div className="text-[#71717a]">Select a layer to edit it.</div>}
              {selected && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">{selected.type === 'text' ? 'Text' : selected.name}</span>
                    <div className="flex gap-1">
                      <button
                        className="p-1 rounded text-[#a1a1aa] hover:text-white"
                        title="Duplicate"
                        onClick={() => {
                          const copy = { ...selected, id: newId(), x: selected.x + 20, y: selected.y + 20 };
                          if (copy.type === 'image') imagesRef.current.set(copy.id, imagesRef.current.get(selected.id)!);
                          add(copy);
                        }}
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        className="p-1 rounded text-[#a1a1aa] hover:text-red-400"
                        title="Delete"
                        onClick={() => {
                          commit(layers.filter((l) => l.id !== selected.id));
                          setSelectedId(null);
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {selected.type === 'text' && (
                    <>
                      <input
                        value={selected.text}
                        onChange={(e) => patch(selected.id, { text: e.target.value })}
                        className="w-full bg-[#18181b] border border-[#3f3f46] rounded px-2 py-1 text-white"
                      />
                      <div className="flex gap-1.5">
                        <select
                          value={selected.font}
                          onChange={(e) => patch(selected.id, { font: e.target.value })}
                          className="flex-1 bg-[#18181b] border border-[#3f3f46] rounded px-1.5 py-0.5 text-white"
                        >
                          {FONTS.map((f) => (
                            <option key={f}>{f}</option>
                          ))}
                        </select>
                        <label className="flex items-center gap-1 text-[#d4d4d8]">
                          <input type="checkbox" checked={selected.bold} onChange={(e) => patch(selected.id, { bold: e.target.checked })} /> Bold
                        </label>
                      </div>
                      {num('Size', selected.size, (v) => patch(selected.id, { size: v }), 8, (size?.[1] ?? 1024) / 2)}
                      {color('Colour', selected.color, (v) => patch(selected.id, { color: v }))}
                      {color('Outline', selected.outlineColor, (v) => patch(selected.id, { outlineColor: v }))}
                      {num('Outline width', selected.outlineWidth, (v) => patch(selected.id, { outlineWidth: v }), 0, 40)}
                    </>
                  )}
                  {selected.type === 'shape' && (
                    <>
                      {num('Width', selected.width, (v) => patch(selected.id, { width: v }), 4, size?.[0] ?? 2048)}
                      {num('Height', selected.height, (v) => patch(selected.id, { height: v }), 4, size?.[1] ?? 2048)}
                      {selected.shape === 'rect' && num('Corner radius', selected.radius, (v) => patch(selected.id, { radius: v }), 0, 200)}
                      {color('Fill', selected.fill, (v) => patch(selected.id, { fill: v }))}
                      {color('Border', selected.stroke, (v) => patch(selected.id, { stroke: v }))}
                      {num('Border width', selected.strokeWidth, (v) => patch(selected.id, { strokeWidth: v }), 0, 60)}
                    </>
                  )}
                  {num('Scale', selected.scale, (v) => patch(selected.id, { scale: v }), 0.02, 5, 0.01)}
                  {num('Rotation', selected.rotation, (v) => patch(selected.id, { rotation: v }), -180, 180)}
                  {num('Opacity', selected.opacity, (v) => patch(selected.id, { opacity: v }), 0, 1, 0.01)}
                  <label className="flex items-center justify-between">
                    <span className="text-[#a1a1aa]">Blend</span>
                    <select
                      value={selected.blend}
                      onChange={(e) => patch(selected.id, { blend: e.target.value as BlendMode })}
                      className="bg-[#18181b] border border-[#3f3f46] rounded px-1.5 py-0.5 text-white"
                    >
                      {BLENDS.map((b) => (
                        <option key={b.v} value={b.v}>{b.label}</option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>
            <div className="flex-1 min-h-0">
              <PedViewport
                selectedItem={item}
                selectedGender={item.gender === 'female' ? 'female' : 'male'}
                isPoppedOut={false}
                isNativeWindow={true}
                onTogglePopOut={() => {}}
                clothingTextureOverride={preview}
                compact
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
