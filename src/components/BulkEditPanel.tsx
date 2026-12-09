import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronDown, Layers, Loader2, RotateCcw, Trash2, Wand2 } from 'lucide-react';
import { AUDIO_OPTIONS, ClothItem, ComponentSlot, DRAWABLE_FLAGS, PedGender, RENDER_FLAGS, SLOT_INFO, isPropSlot } from '../types/cloth';
import { FixContext, convertTextureFormat, optimiseTexture, revertTexture } from '../lib/fixes';
import { ContextMenuEntry } from './ContextMenu';
import { formatSize } from './TextureList';
import { TEXTURE_FORMATS } from './InspectorPanel';

interface BulkEditPanelProps {
  items: ClothItem[];
  fixContext: FixContext;
  onRemove: () => void;
  onFocusItem: (item: ClothItem) => void;
  onContextMenu?: (x: number, y: number, items: ContextMenuEntry[]) => void;
}

const MIXED = '__mixed__';
const inputCls =
  'w-full bg-[#18181b] border border-[#3f3f46] rounded px-2 py-1 text-white text-[11px] focus:outline-none focus:border-[#3b82f6]';

/** The shared value of `get` over `items`, or MIXED. */
function common<T>(items: ClothItem[], get: (i: ClothItem) => T): T | typeof MIXED {
  const first = get(items[0]);
  return items.every((i) => get(i) === first) ? first : MIXED;
}

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="flex flex-col gap-1 min-w-0">
    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#71717a]">{label}</span>
    {children}
  </label>
);

/** Checkbox that shows "some selected" as indeterminate. */
const TriCheck: React.FC<{ state: 'on' | 'off' | 'mixed'; onChange: (on: boolean) => void; label: string; title?: string }> = ({
  state,
  onChange,
  label,
  title,
}) => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'mixed';
  }, [state]);
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-[#d4d4d8] min-w-0" title={title}>
      <input ref={ref} type="checkbox" checked={state === 'on'} onChange={(e) => onChange(e.target.checked)} />
      <span className="truncate">{label}</span>
    </label>
  );
};

const TextCommit: React.FC<{ value: string; placeholder?: string; list?: string; onCommit: (v: string) => void; className?: string }> = ({
  value,
  placeholder,
  list,
  onCommit,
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
      onBlur={() => draft !== value && draft.trim() !== '' && onCommit(draft)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className={`${inputCls} ${className ?? ''}`}
    />
  );
};

export const BulkEditPanel: React.FC<BulkEditPanelProps> = ({ items, fixContext, onRemove, onFocusItem, onContextMenu }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const ids = new Set(items.map((i) => i.id));
  const anyProp = items.some((i) => isPropSlot(i.slot));
  const allProps = items.every((i) => isPropSlot(i.slot));
  const textureCount = items.reduce((n, i) => n + i.textures.length, 0);
  const totalSize = items.reduce((n, i) => n + i.drawable_file.size_bytes + i.textures.reduce((m, t) => m + t.file.size_bytes, 0), 0);
  const findingCount = items.reduce((n, i) => n + i.findings.length, 0);
  const males = items.filter((i) => i.gender === 'male').length;
  const optimisedCount = items.reduce((n, i) => n + i.textures.filter((t) => t.source_path).length, 0);

  /** Apply `fn` to every selected item in the latest list. */
  const patch = (fn: (i: ClothItem) => ClothItem) => fixContext.commit((latest) => latest.map((i) => (ids.has(i.id) ? fn(i) : i)));

  /** Run a texture action over the selected items' textures, one at a time. */
  const eachTexture = async (
    key: string,
    verb: string,
    pick: (t: ClothItem['textures'][number]) => boolean,
    action: (itemId: string, path: string) => Promise<void>
  ) => {
    const jobs = fixContext
      .getItems()
      .filter((i) => ids.has(i.id))
      .flatMap((i) => i.textures.filter(pick).map((t) => ({ id: i.id, path: t.file.path })));
    if (jobs.length === 0) return;
    setBusy(key);
    let done = 0;
    let failed = 0;
    for (const job of jobs) {
      setProgress(`${verb} ${done + 1} / ${jobs.length}`);
      // Skip textures removed or replaced meanwhile.
      if (!fixContext.getItems().some((i) => i.id === job.id && i.textures.some((t) => t.file.path === job.path))) continue;
      try {
        await action(job.id, job.path);
        done++;
      } catch (err) {
        failed++;
        fixContext.log(`${job.path.split(/[\\/]/).pop()}: ${String(err)}`, 'error');
      }
    }
    setBusy(null);
    setProgress(null);
    fixContext.log(`${verb} ${done} texture(s) across ${items.length} drawables${failed ? `, ${failed} failed` : ''}.`, failed ? 'warn' : 'success');
  };
  const optimiseAll = () =>
    eachTexture('optimise', 'Optimised', () => true, async (id, path) => fixContext.commit(await optimiseTexture(fixContext, id, path)));
  const convertAll = (fmt: string) =>
    eachTexture('convert', 'Converted', () => true, async (id, path) => fixContext.commit(await convertTextureFormat(fixContext, id, path, fmt)));
  const revertAll = () => eachTexture('revert', 'Reverted', (t) => !!t.source_path, (id, path) => revertTexture(fixContext, id, path));

  const gender = common(items, (i) => i.gender);
  const slot = common(items, (i) => i.slot);
  const variation = common(items, (i) => i.model_variation);
  const audio = common(items, (i) => i.audio);
  const heels = common(items, (i) => i.expression_mods[4]);
  const flagState = (get: (i: ClothItem) => number, bit: number): 'on' | 'off' | 'mixed' => {
    const on = items.filter((i) => (get(i) & bit) !== 0).length;
    return on === 0 ? 'off' : on === items.length ? 'on' : 'mixed';
  };

  const btn =
    'flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-medium bg-[#26262a] hover:bg-[#303036] text-[#e4e4e7] border-[#3a3a40] disabled:opacity-40';

  return (
    <div className="@container h-full w-full bg-[#1e1e21] flex flex-col select-none text-[12px] min-w-0">
      <div className="px-3 pt-2.5 pb-2 border-b border-[#2d2d32] bg-[#1b1b1e] space-y-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-md bg-[#1d3557] flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-[#93c5fd]" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-white">{items.length} drawables selected</div>
            <div className="flex flex-wrap gap-x-2.5 text-[10px] text-[#a1a1aa]">
              <span>{males} male</span>
              <span>{items.length - males} female</span>
              <span>{textureCount} textures</span>
              <span>{formatSize(totalSize)}</span>
              {findingCount > 0 && <span className="text-amber-400">{findingCount} findings</span>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button className={btn} disabled={busy !== null || textureCount === 0} onClick={optimiseAll}>
            {busy === 'optimise' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
            Optimize all textures
          </button>
          <button
            className={btn}
            disabled={busy !== null || textureCount === 0}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onContextMenu?.(
                r.left,
                r.bottom + 2,
                TEXTURE_FORMATS.map((f) => ({ label: `Convert all to ${f.label}`, icon: <ArrowLeftRight className="w-3.5 h-3.5" />, onClick: () => convertAll(f.id) }))
              );
            }}
          >
            {busy === 'convert' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowLeftRight className="w-3.5 h-3.5" />}
            Convert
            <ChevronDown className="w-3 h-3 opacity-70" />
          </button>
          {optimisedCount > 0 && (
            <button className={btn} disabled={busy !== null} onClick={revertAll} title="Use the original files again">
              {busy === 'revert' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
              Revert {optimisedCount}
            </button>
          )}
          <button className={`${btn} text-red-300 hover:bg-red-900/40`} disabled={busy !== null} onClick={onRemove}>
            <Trash2 className="w-3.5 h-3.5" />
            Remove from project
          </button>
          {progress && <span className="text-[10px] text-[#a1a1aa] font-mono">{progress}</span>}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        <div className="grid grid-cols-1 @3xl:grid-cols-[minmax(0,1fr)_minmax(240px,320px)] gap-3">
          <div className="space-y-3 min-w-0">
            <div className="text-[11px] text-[#71717a]">Changes apply to every selected drawable. Mixed values are left alone until you pick one.</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              <Field label="Gender">
                <select
                  value={gender}
                  onChange={(e) =>
                    patch((i) => ({ ...i, gender: e.target.value as PedGender, findings: i.findings.filter((f) => f.code !== 'gender_guessed') }))
                  }
                  className={inputCls}
                >
                  {gender === MIXED && <option value={MIXED}>Mixed</option>}
                  <option value="male">Male (mp_m_freemode_01)</option>
                  <option value="female">Female (mp_f_freemode_01)</option>
                </select>
              </Field>
              <Field label="Drawable type">
                <select value={slot} onChange={(e) => patch((i) => ({ ...i, slot: e.target.value as ComponentSlot }))} className={inputCls}>
                  {slot === MIXED && <option value={MIXED}>Mixed</option>}
                  {slot === 'unknown' && <option value="unknown">Choose...</option>}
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
              </Field>
              {!anyProp && (
                <Field label="Body type">
                  <div className="flex bg-[#18181b] border border-[#3f3f46] rounded p-0.5 text-[11px]">
                    {[
                      { v: 'u', label: 'Normal (_u)' },
                      { v: 'r', label: 'Skin (_r)' },
                    ].map((o) => (
                      <button
                        key={o.v}
                        onClick={() => patch((i) => ({ ...i, model_variation: o.v }))}
                        className={`flex-1 px-1.5 py-0.5 rounded ${variation === o.v ? 'bg-[#3b82f6] text-white' : 'text-[#a1a1aa] hover:text-white'}`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </Field>
              )}
              <Field label="Audio preset">
                <TextCommit
                  value={audio === MIXED ? '' : audio}
                  placeholder={audio === MIXED ? 'Mixed' : ''}
                  list="wv-bulk-audio"
                  onCommit={(v) => patch((i) => ({ ...i, audio: v.trim() }))}
                  className="font-mono"
                />
                <datalist id="wv-bulk-audio">
                  {AUDIO_OPTIONS.map((a) => (
                    <option key={a} value={a} />
                  ))}
                </datalist>
              </Field>
              {!allProps && (
                <Field label="High heels (0-1)">
                  <TextCommit
                    value={heels === MIXED ? '' : String(heels)}
                    placeholder={heels === MIXED ? 'Mixed' : ''}
                    onCommit={(v) => {
                      const n = Math.max(0, Math.min(1, parseFloat(v)));
                      if (!isNaN(n))
                        patch((i) => {
                          if (isPropSlot(i.slot)) return i;
                          const mods = [...i.expression_mods] as ClothItem['expression_mods'];
                          mods[4] = n;
                          return { ...i, expression_mods: mods };
                        });
                    }}
                    className="font-mono"
                  />
                </Field>
              )}
            </div>

            <div className="border border-[#2d2d32] rounded-md bg-[#1b1b1e]">
              <div className="px-3 py-1.5 border-b border-[#2d2d32] text-[11px] font-semibold text-[#d4d4d8]">Selected drawables</div>
              <div className="max-h-[320px] overflow-y-auto">
                {items.map((i) => (
                  <button
                    key={i.id}
                    onClick={() => onFocusItem(i)}
                    className="w-full flex items-center gap-2 px-3 py-1 border-b border-[#232327] last:border-b-0 hover:bg-[#232328] text-left"
                    title="Edit this drawable alone"
                  >
                    <span className="font-mono text-[10px] text-[#60a5fa] w-8">#{String(i.drawable_index).padStart(3, '0')}</span>
                    <span className="flex-1 truncate text-[11px] text-[#e4e4e7]">{i.label || i.drawable_file.filename}</span>
                    <span className="text-[10px] text-[#71717a]">{i.gender === 'male' ? 'M' : 'F'}</span>
                    <span className="text-[10px] text-[#71717a] w-14 text-right">{i.textures.length} tex</span>
                    {i.findings.length > 0 && <span className="text-[10px] text-amber-400">{i.findings.length}!</span>}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="border border-[#2d2d32] rounded-md bg-[#1b1b1e] self-start">
            <div className="px-3 py-1.5 border-b border-[#2d2d32] text-[11px] font-semibold text-[#d4d4d8]">Options</div>
            <div className="p-3 space-y-3">
              {anyProp && (
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#71717a] mb-1">Render (props)</div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {RENDER_FLAGS.map((f) => (
                      <TriCheck
                        key={f.bit}
                        label={f.name.replace('PRF_', '')}
                        state={flagState((i) => i.render_flags, f.bit)}
                        onChange={(on) =>
                          patch((i) =>
                            isPropSlot(i.slot) ? { ...i, render_flags: on ? i.render_flags | f.bit : i.render_flags & ~f.bit } : i
                          )
                        }
                      />
                    ))}
                  </div>
                </div>
              )}
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#71717a] mb-1">Behaviour flags</div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                  {DRAWABLE_FLAGS.map((f) => (
                    <TriCheck
                      key={f.bit}
                      label={f.hint}
                      title={f.name}
                      state={flagState((i) => i.flags, f.bit)}
                      onChange={(on) => patch((i) => ({ ...i, flags: on ? i.flags | f.bit : i.flags & ~f.bit }))}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
