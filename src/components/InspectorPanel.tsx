import React, { useEffect, useState } from 'react';
import {
  AUDIO_OPTIONS,
  ClothFile,
  ClothItem,
  ComponentSlot,
  DRAWABLE_FLAGS,
  PedGender,
  RENDER_FLAGS,
  SLOT_INFO,
  TextureBudgetReport,
  isPropSlot,
} from '../types/cloth';
import {
  FileText,
  Copy,
  Check,
  AlertTriangle,
  ScanSearch,
  Loader2,
  ChevronUp,
  ChevronDown,
  Trash2,
  Plus,
  Brush,
  Wand2,
  FolderOpen,
  Eye,
  RotateCcw,
} from 'lucide-react';
import { SlotIndexInput } from './SlotIndexInput';
import { tauriInvoke } from '../lib/tauri';
import { FixContext, addTexturesTo, convertTextureFormat, fixesFor, optimiseTexture } from '../lib/fixes';
import { ContextMenuEntry } from './ContextMenu';

interface InspectorPanelProps {
  item: ClothItem | null;
  activeTextureIndex: number;
  onSelectTexture: (index: number) => void;
  fixContext: FixContext;
  onChange: (item: ClothItem) => void;
  onUpdateSlotIndex: (id: string, newIndex: number) => void;
  onOpenStudio: (itemId: string, textureIndex: number) => void;
  onRevealPath?: (path: string) => void;
  onContextMenu?: (x: number, y: number, items: ContextMenuEntry[]) => void;
}

const formatSize = (bytes: number) => {
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${mb.toFixed(2)} MB`;
};

const Section: React.FC<{ title: string; children: React.ReactNode; right?: React.ReactNode; className?: string }> = ({
  title,
  children,
  right,
  className,
}) => (
  <div className={`border border-[#2d2d32] rounded bg-[#1b1b1e] p-2.5 space-y-2 min-w-0 ${className ?? ''}`}>
    <div className="flex items-center justify-between -mt-0.5">
      <span className="text-[11px] font-semibold text-[#a1a1aa]">{title}</span>
      {right}
    </div>
    {children}
  </div>
);

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-2">
    <span className="text-[#a1a1aa] shrink-0">{label}</span>
    {children}
  </div>
);

const inputCls =
  'bg-[#18181b] border border-[#3f3f46] rounded px-2 py-0.5 text-white text-[11px] focus:outline-none focus:border-[#3b82f6]';
const smallBtn = 'p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2b2b30] disabled:opacity-40';

/** Text field that commits on blur / Enter. */
const CommitInput: React.FC<{ value: string; onCommit: (v: string) => void; placeholder?: string; list?: string; className?: string }> = ({
  value,
  onCommit,
  placeholder,
  list,
  className,
}) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      value={draft}
      list={list}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className={`${inputCls} ${className ?? ''}`}
    />
  );
};

const Slider: React.FC<{ value: number; min: number; max: number; step: number; onCommit: (v: number) => void }> = ({
  value,
  min,
  max,
  step,
  onCommit,
}) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="flex items-center gap-2 flex-1 justify-end">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => setDraft(parseFloat(e.target.value))}
        onPointerUp={() => draft !== value && onCommit(draft)}
        onKeyUp={() => draft !== value && onCommit(draft)}
        className="w-28 accent-[#3b82f6]"
      />
      <span className="font-mono text-[10px] w-9 text-right text-[#d4d4d8]">{draft.toFixed(2)}</span>
    </div>
  );
};

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  item,
  activeTextureIndex,
  onSelectTexture,
  fixContext,
  onChange,
  onUpdateSlotIndex,
  onOpenStudio,
  onRevealPath,
  onContextMenu,
}) => {
  const [copied, setCopied] = useState(false);
  const [reports, setReports] = useState<TextureBudgetReport[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    setReports(null);
    setError(null);
  }, [item?.id]);

  if (!item) {
    return (
      <div className="h-full w-full bg-[#1e1e21] flex flex-col items-center justify-center p-6 text-center text-[#71717a] text-[12px] select-none">
        <FileText className="w-8 h-8 mb-2 opacity-40 text-[#a1a1aa]" />
        <span className="font-medium text-[#a1a1aa]">No Item Selected</span>
        <span className="text-[11px] mt-1">Select a drawable to edit its settings.</span>
      </div>
    );
  }

  const isProp = isPropSlot(item.slot);
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(null);
    }
  };
  const set = (patch: Partial<ClothItem>) => onChange({ ...item, ...patch });
  const setMod = (index: number, v: number) => {
    const mods = [...item.expression_mods] as ClothItem['expression_mods'];
    mods[index] = v;
    set({ expression_mods: mods });
  };
  const moveTexture = (from: number, to: number) => {
    const textures = [...item.textures];
    const [t] = textures.splice(from, 1);
    textures.splice(to, 0, t);
    set({ textures });
  };
  const totalItemSize = item.drawable_file.size_bytes + item.textures.reduce((acc, t) => acc + t.file.size_bytes, 0);

  return (
    <div className="@container h-full w-full bg-[#1e1e21] flex flex-col select-none text-[12px] min-w-0">
      <div className="px-3 py-1.5 border-b border-[#2d2d32] flex items-center justify-between gap-2 bg-[#1b1b1e]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-semibold text-[#a1a1aa] uppercase tracking-wider shrink-0">{isProp ? 'Ped prop edit' : 'Drawable edit'}</span>
          <span className="font-mono text-[11px] text-white truncate" title="File name in the exported pack">
            {item.drawable_file.filename}
          </span>
          <button
            onClick={() => {
              navigator.clipboard.writeText(item.drawable_file.path);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="text-[#71717a] hover:text-white shrink-0"
            title="Copy source path"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
        <span className="font-mono text-[10px] text-[#3b82f6] shrink-0">#{String(item.drawable_index).padStart(3, '0')}</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {item.findings.length > 0 && (
          <div className="bg-[#2a1a1c] border border-red-900/60 rounded p-2 text-red-200 text-[11px] space-y-1.5">
            <div className="font-semibold flex items-center gap-1.5 text-red-400">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Findings</span>
            </div>
            {item.findings.map((f, idx) => {
              const actions = fixesFor(item, f, fixContext);
              return (
                <div key={`${f.code}-${idx}`} className="pl-5 space-y-1">
                  <div className="opacity-90">{f.message}</div>
                  {actions.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {actions.map((a) => {
                        const key = `${f.code}-${idx}-${a.label}`;
                        return (
                          <button
                            key={a.label}
                            disabled={busy !== null}
                            onClick={() => run(key, a.run)}
                            className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium disabled:opacity-50 ${
                              a.danger ? 'bg-red-900/60 hover:bg-red-800 text-red-100' : 'bg-[#3b82f6]/30 hover:bg-[#3b82f6]/50 text-blue-100'
                            }`}
                          >
                            {busy === key ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
                            {a.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {error && <div className="text-[11px] text-red-400 break-words">{error}</div>}

        {/* Top row, as in Durty: name / identity (postfix) / first-person model */}
        <div className="grid grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-3 gap-3 items-start">
          <Section title="Name">
            <CommitInput value={item.label} placeholder="Label (optional, for you)" onCommit={(label) => set({ label })} className="w-full" />
            <div className="text-[10px] text-[#71717a]">Shown in the list instead of the file name. Not exported.</div>
          </Section>
          <Section title="Identity">
          <Row label="Component">
            <select
              value={item.slot}
              onChange={(e) => set({ slot: e.target.value as ComponentSlot })}
              className={`${inputCls} max-w-[170px]`}
            >
              {item.slot === 'unknown' && <option value="unknown">Choose...</option>}
              <optgroup label="Components">
                {SLOT_INFO.filter((s) => !s.prop).map((s) => (
                  <option key={s.slot} value={s.slot}>{`${s.code} - ${s.name}`}</option>
                ))}
              </optgroup>
              <optgroup label="Props">
                {SLOT_INFO.filter((s) => s.prop).map((s) => (
                  <option key={s.slot} value={s.slot}>{`${s.code} - ${s.name}`}</option>
                ))}
              </optgroup>
            </select>
          </Row>
          <Row label="Ped">
            <select
              value={item.gender}
              onChange={(e) =>
                set({
                  gender: e.target.value as PedGender,
                  findings: item.findings.filter((f) => f.code !== 'gender_guessed'),
                })
              }
              className={inputCls}
            >
              <option value="male">Male (mp_m_freemode_01)</option>
              <option value="female">Female (mp_f_freemode_01)</option>
            </select>
          </Row>
          <Row label="Slot number">
            <SlotIndexInput
              value={item.drawable_index}
              onCommit={(val) => onUpdateSlotIndex(item.id, val)}
              className="w-20 bg-[#18181b] border border-[#3f3f46] rounded px-2 py-0.5 text-right font-mono text-white text-[11px] focus:outline-none focus:border-[#3b82f6]"
            />
          </Row>
          {!isProp && (
            <Row label="Body type">
              <div className="flex bg-[#18181b] border border-[#3f3f46] rounded p-0.5 text-[11px]">
                {[
                  { v: 'u', label: 'Normal (_u)' },
                  { v: 'r', label: 'Skin (_r)' },
                ].map((o) => (
                  <button
                    key={o.v}
                    onClick={() => set({ model_variation: o.v })}
                    className={`px-1.5 py-0.5 rounded ${item.model_variation === o.v ? 'bg-[#3b82f6] text-white' : 'text-[#a1a1aa] hover:text-white'}`}
                    title={o.v === 'r' ? 'Shows skin; textures use _whi and follow skin tone' : 'Standard clothing; textures use _uni'}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </Row>
          )}
        </Section>
          {!isProp && (
          <Section title="First-person model">
            <div className="bg-[#18181b] border border-[#2d2d32] rounded p-1.5 text-[10px] font-mono text-[#a1a1aa] break-all">
              {item.first_person_path ?? 'None (the normal model is used in first person)'}
            </div>
            <div className="flex gap-1.5">
              <button
                onClick={() =>
                  run('fp', async () => {
                    const [p] = await tauriInvoke<string[]>('pick_files', { kind: 'ydd' });
                    if (p) set({ first_person_path: p });
                  })
                }
                className="px-2 py-0.5 rounded bg-[#27272a] hover:bg-[#323238] text-[#d4d4d8] text-[11px]"
              >
                Select...
              </button>
              {item.first_person_path && (
                <button onClick={() => set({ first_person_path: null })} className="px-2 py-0.5 rounded bg-[#27272a] hover:bg-[#323238] text-[#d4d4d8] text-[11px]">
                  Clear
                </button>
              )}
            </div>
          </Section>
        )}
        </div>

        {/* Main row, as in Durty: textures beside flags / settings */}
        <div className="grid grid-cols-1 @2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3 items-start">
          <Section
          title={`Textures (${item.textures.length})`}
          right={
            <button
              onClick={() => run('add', () => addTexturesTo(fixContext, item.id))}
              className="flex items-center gap-1 text-[10px] text-[#60a5fa] hover:text-white"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
          }
        >
          {item.textures.length === 0 && (
            <div className="text-[11px] text-amber-400/80 italic p-2 bg-[#252015] border border-amber-900/40 rounded">No textures yet.</div>
          )}
          {item.textures.map((tex, i) => {
            const isPreviewed = i === activeTextureIndex;
            return (
            <div
              key={tex.file.path}
              onClick={() => onSelectTexture(i)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onSelectTexture(i);
                const entries: ContextMenuEntry[] = [
                  {
                    label: 'Preview on 3D Ped',
                    icon: <Eye className="w-3.5 h-3.5" />,
                    onClick: () => onSelectTexture(i),
                  },
                  {
                    label: 'Edit in Texture Studio',
                    icon: <Brush className="w-3.5 h-3.5" />,
                    onClick: () => onOpenStudio(item.id, i),
                  },
                  {
                    label: `Optimise (${(fixContext.textureFormat ?? 'bc7').toUpperCase()}, max ${fixContext.maxDim ?? 2048} px)`,
                    icon: <Wand2 className="w-3.5 h-3.5" />,
                    disabled: busy !== null,
                    onClick: () =>
                      run(`opt-${i}`, async () => {
                        const apply = await optimiseTexture(fixContext, item.id, tex.file.path);
                        await fixContext.commit(apply(fixContext.items));
                      }),
                  },
                  'separator',
                  ...(['bc7', 'bc3', 'bc1', 'bc2', 'bc5', 'rgba'] as const).map((fmt) => ({
                    label: `Convert to ${fmt === 'bc3' ? 'DXT5 (BC3)' : fmt === 'bc1' ? 'DXT1 (BC1)' : fmt === 'bc2' ? 'DXT3 (BC2)' : fmt === 'bc5' ? 'ATI2 (BC5)' : fmt.toUpperCase()}`,
                    disabled: busy !== null,
                    onClick: () =>
                      run(`conv-${i}-${fmt}`, async () => {
                        const apply = await convertTextureFormat(fixContext, item.id, tex.file.path, fmt);
                        await fixContext.commit(apply(fixContext.items));
                      }),
                  })),
                  'separator',
                  {
                    label: tex.source_path ? 'Open Cached / Edited File Location' : 'Open File Location',
                    icon: <FolderOpen className="w-3.5 h-3.5" />,
                    onClick: () => onRevealPath?.(tex.file.path),
                  },
                ];
                if (tex.source_path) {
                  entries.push({
                    label: 'Open Original Source File Location',
                    icon: <FolderOpen className="w-3.5 h-3.5" />,
                    onClick: () => onRevealPath?.(tex.source_path!),
                  });
                }
                entries.push({
                  label: 'Copy File Path',
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onClick: () => navigator.clipboard.writeText(tex.file.path),
                });
                if (tex.source_path) {
                  entries.push('separator', {
                    label: 'Revert to Original',
                    icon: <RotateCcw className="w-3.5 h-3.5" />,
                    disabled: busy !== null,
                    onClick: () =>
                      run(`rev-${i}`, async () => {
                        const origPath = tex.source_path!;
                        let fileMeta: Partial<ClothFile> = { path: origPath };
                        try {
                          const info = await tauriInvoke<ClothFile>('inspect_asset_file', { path: origPath });
                          fileMeta = { path: origPath, size_bytes: info.size_bytes, is_oversized: info.is_oversized };
                        } catch {}
                        const reverted = fixContext.items.map((it) =>
                          it.id === item.id
                            ? {
                                ...it,
                                textures: it.textures.map((t, j) =>
                                  j === i ? { ...t, file: { ...t.file, ...fileMeta }, source_path: null, studio_doc: t.studio_doc } : t
                                ),
                              }
                            : it
                        );
                        try {
                          const annotated = await tauriInvoke<ClothItem[]>('annotate_items', { items: reverted });
                          await fixContext.commit(annotated);
                        } catch {
                          await fixContext.commit(reverted);
                        }
                      }),
                  });
                }
                entries.push('separator', {
                  label: 'Remove Texture',
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  danger: true,
                  onClick: () => set({ textures: item.textures.filter((_, j) => j !== i) }),
                });
                onContextMenu?.(e.clientX, e.clientY, entries);
              }}
              className={`bg-[#18181b] border rounded p-1.5 space-y-1 font-mono text-[11px] cursor-pointer transition-colors ${
                isPreviewed ? 'border-[#3b82f6] bg-[#1c2330]' : 'border-[#2d2d32] hover:border-[#3f3f46]'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 truncate mr-2">
                  <span className={`px-1 rounded text-[10px] ${isPreviewed ? 'bg-[#3b82f6] text-white' : 'bg-[#27272a] text-[#a1a1aa]'}`}>
                    {tex.texture_letter}
                  </span>
                  <span className="truncate text-[#d4d4d8]" title={tex.file.path}>
                    {tex.file.filename}
                  </span>
                </div>
                <span className={tex.file.is_oversized ? 'text-amber-400 font-semibold' : 'text-[#71717a]'}>{formatSize(tex.file.size_bytes)}</span>
              </div>
              {tex.source_path && (
                <div className="text-[10px] text-emerald-400/80">
                  {tex.studio_doc ? 'Edited in Texture Studio' : 'Optimised copy'}
                </div>
              )}
              <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                <button className={smallBtn} disabled={i === 0} onClick={() => moveTexture(i, i - 1)} title="Move up (earlier letter)">
                  <ChevronUp className="w-3 h-3" />
                </button>
                <button className={smallBtn} disabled={i === item.textures.length - 1} onClick={() => moveTexture(i, i + 1)} title="Move down">
                  <ChevronDown className="w-3 h-3" />
                </button>
                <button className={smallBtn} onClick={() => onOpenStudio(item.id, i)} title="Edit in Texture Studio">
                  <Brush className="w-3 h-3" />
                </button>
                <button
                  className={smallBtn}
                  disabled={busy !== null}
                  onClick={() =>
                    run(`opt-${i}`, async () => {
                      const apply = await optimiseTexture(fixContext, item.id, tex.file.path);
                      await fixContext.commit(apply(fixContext.items));
                    })
                  }
                  title="Optimise: max 2048 px, regenerate mipmaps"
                >
                  {busy === `opt-${i}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
                </button>
                {tex.source_path && (
                  <button
                    className={`${smallBtn} text-[10px] px-1.5`}
                    disabled={busy !== null}
                    onClick={() =>
                      run(`rev-${i}`, async () => {
                        const origPath = tex.source_path!;
                        let fileMeta: Partial<ClothFile> = { path: origPath };
                        try {
                          const info = await tauriInvoke<ClothFile>('inspect_asset_file', { path: origPath });
                          fileMeta = { path: origPath, size_bytes: info.size_bytes, is_oversized: info.is_oversized };
                        } catch {
                          // File may be missing; keep path and let annotate/refresh flag it
                        }
                        const reverted = fixContext.items.map((it) =>
                          it.id === item.id
                            ? {
                                ...it,
                                textures: it.textures.map((t, j) =>
                                  j === i ? { ...t, file: { ...t.file, ...fileMeta }, source_path: null, studio_doc: t.studio_doc } : t
                                ),
                              }
                            : it
                        );
                        try {
                          const annotated = await tauriInvoke<ClothItem[]>('annotate_items', { items: reverted });
                          await fixContext.commit(annotated);
                        } catch {
                          await fixContext.commit(reverted);
                        }
                      })
                    }
                    title="Use the original file again"
                  >
                    Revert
                  </button>
                )}
                <div className="flex-1" />
                <button
                  className={`${smallBtn} hover:text-red-400`}
                  onClick={() => set({ textures: item.textures.filter((_, j) => j !== i) })}
                  title="Remove texture"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
            );
          })}
          {item.textures.length > 0 && (
            <button
              onClick={() =>
                run('analyse', async () =>
                  setReports(
                    await Promise.all(
                      item.textures.map((t) => tauriInvoke<TextureBudgetReport>('analyze_texture_budget', { path: t.file.path }))
                    )
                  )
                )
              }
              disabled={busy !== null}
              className="w-full flex items-center justify-center gap-1.5 px-2 py-1 rounded bg-[#27272a] hover:bg-[#323238] text-[#d4d4d8] text-[11px] disabled:opacity-60"
            >
              {busy === 'analyse' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanSearch className="w-3.5 h-3.5" />}
              Analyse textures
            </button>
          )}
          {reports?.map((r) => (
            <div key={r.file_path} className="bg-[#18181b] border border-[#2d2d32] rounded p-1.5 text-[11px] space-y-1">
              <div className="font-mono text-[#d4d4d8] truncate">{r.filename}</div>
              {r.textures.map((t) => (
                <div key={t.name} className="flex justify-between font-mono text-[10px] text-[#a1a1aa]">
                  <span className="truncate mr-2">{t.name}</span>
                  <span className={t.mip_levels <= 1 ? 'text-amber-400' : ''}>
                    {t.width}x{t.height} {t.format.replace('D3DFMT_', '')} {t.mip_levels} mip{t.mip_levels === 1 ? '' : 's'}
                  </span>
                </div>
              ))}
              <div className={r.exceeds_budget ? 'text-amber-400' : 'text-[#71717a]'}>{r.recommended_action}</div>
            </div>
          ))}
        </Section>
          <Section title="Game settings">
          <Row label="Audio">
            <CommitInput value={item.audio} list="ocs-audio" onCommit={(audio) => set({ audio: audio.trim() || 'none' })} className="w-40 font-mono" />
            <datalist id="ocs-audio">
              {AUDIO_OPTIONS.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </Row>
          {!isProp && (
            <Row label="High heels">
              <Slider value={item.expression_mods[4]} min={0} max={1} step={0.01} onCommit={(v) => setMod(4, v)} />
            </Row>
          )}
          {item.slot === 'hair' && (
            <Row label="Hair shrink">
              <Slider value={item.expression_mods[2]} min={0} max={0.5} step={0.005} onCommit={(v) => setMod(2, v)} />
            </Row>
          )}
          {isProp && (
            <Row label="Hair under prop">
              <Slider value={item.expression_mods[0]} min={-1} max={0} step={0.01} onCommit={(v) => setMod(0, v)} />
            </Row>
          )}
          {isProp && (
            <Row label="Render">
              <div className="flex gap-2">
                {RENDER_FLAGS.map((f) => (
                  <label key={f.bit} className="flex items-center gap-1 text-[10px] font-mono text-[#d4d4d8]">
                    <input
                      type="checkbox"
                      checked={(item.render_flags & f.bit) !== 0}
                      onChange={(e) => set({ render_flags: e.target.checked ? item.render_flags | f.bit : item.render_flags & ~f.bit })}
                    />
                    {f.name.replace('PRF_', '')}
                  </label>
                ))}
              </div>
            </Row>
          )}
          <details className="text-[11px]">
            <summary className="cursor-pointer text-[#a1a1aa]">
              Flags <span className="font-mono text-[10px] text-[#71717a]">({item.flags})</span>
            </summary>
            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 mt-1.5">
              {DRAWABLE_FLAGS.map((f) => (
                <label key={f.bit} className="flex items-center gap-1 text-[10px] font-mono text-[#d4d4d8]" title={f.hint}>
                  <input
                    type="checkbox"
                    checked={(item.flags & f.bit) !== 0}
                    onChange={(e) => set({ flags: e.target.checked ? item.flags | f.bit : item.flags & ~f.bit })}
                  />
                  <span className="truncate">{f.name}</span>
                </label>
              ))}
            </div>
          </details>
          <button onClick={() => setShowAdvanced(!showAdvanced)} className="text-[10px] text-[#71717a] hover:text-white">
            {showAdvanced ? 'Hide' : 'Show'} raw expression mods
          </button>
          {showAdvanced && (
            <div className="grid grid-cols-5 gap-1">
              {item.expression_mods.map((v, i) => (
                <CommitInput
                  key={i}
                  value={String(v)}
                  onCommit={(s) => {
                    const n = parseFloat(s);
                    if (!isNaN(n)) setMod(i, n);
                  }}
                  className="w-full font-mono text-center"
                />
              ))}
            </div>
          )}
        </Section>
        </div>

        <Section title="Details">
          <Row label="Total size">
            <span className={`font-mono ${totalItemSize > 16 * 1024 * 1024 ? 'text-amber-400 font-semibold' : 'text-[#d4d4d8]'}`}>
              {formatSize(totalItemSize)}
            </span>
          </Row>
          <Row label="Name hash">
            <span className="font-mono text-[#3b82f6]" title="JOAAT of the file name without extension">
              {item.drawable_file.joaat_hex}
            </span>
          </Row>
          <div
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const entries: ContextMenuEntry[] = [
                {
                  label: 'Open File Location',
                  icon: <FolderOpen className="w-3.5 h-3.5" />,
                  onClick: () => onRevealPath?.(item.drawable_file.path),
                },
                {
                  label: 'Copy File Path',
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onClick: () => navigator.clipboard.writeText(item.drawable_file.path),
                },
              ];
              if (fixContext.projectDir) {
                entries.push({
                  label: 'Open Project Cache Folder',
                  icon: <FolderOpen className="w-3.5 h-3.5" />,
                  onClick: () => onRevealPath?.(`${fixContext.projectDir}\\Cache\\drawables`),
                });
              }
              onContextMenu?.(e.clientX, e.clientY, entries);
            }}
            className="bg-[#18181b] border border-[#2d2d32] rounded p-2 text-[10px] font-mono text-[#a1a1aa] break-all select-all cursor-context-menu"
          >
            {item.drawable_file.path}
          </div>
        </Section>
      </div>
    </div>
  );
};
