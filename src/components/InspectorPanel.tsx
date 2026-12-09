import React, { useEffect, useState } from 'react';
import {
  ClothItem,
  ComponentSlot,
  DRAWABLE_FLAGS,
  Finding,
  FindingCode,
  PedGender,
  RENDER_FLAGS,
  SLOT_INFO,
  TextureBudgetReport,
  isPropSlot,
} from '../types/cloth';
import {
  AlertTriangle,
  ArrowLeftRight,
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  SquareDashed,
  FileText,
  FolderOpen,
  Glasses,
  Layers,
  Link2,
  Link2Off,
  ClipboardPaste,
  Loader2,
  Pencil,
  Unlink,
  Plus,
  Replace,
  RotateCcw,
  ScanSearch,
  Shirt,
  Trash2,
  Wand2,
} from 'lucide-react';
import { SlotIndexInput } from './SlotIndexInput';
import { AudioPresetSelect } from './AudioPresetSelect';
import { TextureDrop, TextureList, formatSize } from './TextureList';
import { tauriInvoke } from '../lib/tauri';
import {
  FixContext,
  ImportProgress,
  addTexturesTo,
  bakeSourceFile,
  convertTextureFormat,
  fixesFor,
  linkSourceFile,
  optimiseTexture,
  replaceTexture,
  revertTexture,
  setPreviewSource,
  unlinkSourceFile,
} from '../lib/fixes';
import { ContextMenuEntry } from './ContextMenu';
import { addDummyTextures } from '../lib/drawables';
import { TextureClipboard, pasteTexturesAsReference, sharedCounts, unlinkSharedTexture } from '../lib/sharedTextures';

interface InspectorPanelProps {
  item: ClothItem | null;
  activeTextureIndex: number;
  onSelectTexture: (index: number) => void;
  fixContext: FixContext;
  onChange: (item: ClothItem) => void;
  onUpdateSlotIndex: (id: string, newIndex: number) => void;
  onRevealPath?: (path: string) => void;
  onContextMenu?: (x: number, y: number, items: ContextMenuEntry[]) => void;
  is3DPreviewOpen?: boolean;
  onToggle3DPreview?: () => void;
  /** Textures copied for pasting as linked copies. */
  textureClipboard?: TextureClipboard | null;
  onCopyTextures?: (clip: TextureClipboard) => void;
}

export const TEXTURE_FORMATS: { id: string; label: string }[] = [
  { id: 'bc7', label: 'BC7 (best quality)' },
  { id: 'bc3', label: 'DXT5 (BC3)' },
  { id: 'bc1', label: 'DXT1 (BC1, no alpha)' },
  { id: 'bc2', label: 'DXT3 (BC2)' },
  { id: 'bc5', label: 'ATI2 (BC5)' },
  { id: 'rgba', label: 'RGBA (uncompressed)' },
];

const FINDING_TITLES: Record<FindingCode, string> = {
  slot_collision: 'Slot collision',
  no_textures: 'No textures',
  too_many_textures: 'Too many textures',
  gender_guessed: 'Gender guessed',
  unrecognised_name: 'Unrecognised file name',
  oversized_drawable: 'Drawable too large',
  oversized_texture: 'Texture too large (file size)',
  texture_no_mipmaps: 'Missing mipmaps',
  texture_too_large: 'Texture resolution too high',
  texture_unreadable: 'Unreadable texture',
  missing_file: 'Missing file',
};

// ---------------------------------------------------------------- small building blocks

const inputCls =
  'w-full bg-[#18181b] border border-[#3f3f46] rounded px-2 py-1 text-white text-[11px] focus:outline-none focus:border-[#3b82f6]';

const Field: React.FC<{ label: string; children: React.ReactNode; hint?: string }> = ({ label, children, hint }) => (
  <label className="flex flex-col gap-1 min-w-0" title={hint}>
    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#71717a]">{label}</span>
    {children}
  </label>
);

const Card: React.FC<{ title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }> = ({
  title,
  right,
  children,
  className,
}) => (
  <div className={`border border-[#2d2d32] rounded-md bg-[#1b1b1e] flex flex-col min-w-0 ${className ?? ''}`}>
    <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#2d2d32]">
      <span className="text-[11px] font-semibold text-[#d4d4d8]">{title}</span>
      {right}
    </div>
    {children}
  </div>
);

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

const Slider: React.FC<{ label: string; value: number; min: number; max: number; step: number; onCommit: (v: number) => void }> = ({
  label,
  value,
  min,
  max,
  step,
  onCommit,
}) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] text-[#a1a1aa] w-28 shrink-0">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => setDraft(parseFloat(e.target.value))}
        onPointerUp={() => draft !== value && onCommit(draft)}
        onKeyUp={() => draft !== value && onCommit(draft)}
        className="flex-1 min-w-0 accent-[#3b82f6]"
      />
      <span className="font-mono text-[10px] w-9 text-right text-[#d4d4d8]">{draft.toFixed(2)}</span>
    </div>
  );
};

const ToolButton: React.FC<{
  icon: React.ReactNode;
  label: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  active?: boolean;
  menu?: boolean;
  title?: string;
}> = ({ icon, label, onClick, disabled, active, menu, title }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={title}
    className={`flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-medium transition-colors disabled:opacity-40 ${
      active
        ? 'bg-[#1e293b] text-[#38bdf8] border-[#0284c7]'
        : 'bg-[#26262a] hover:bg-[#303036] text-[#e4e4e7] border-[#3a3a40]'
    }`}
  >
    {icon}
    {label}
    {menu && <ChevronDown className="w-3 h-3 opacity-70" />}
  </button>
);

const FooterButton: React.FC<{ icon: React.ReactNode; label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; danger?: boolean; title?: string }> = ({
  icon,
  label,
  onClick,
  disabled,
  danger,
  title,
}) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={title}
    className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] disabled:opacity-40 ${
      danger ? 'text-red-300 hover:bg-red-900/40' : 'text-[#d4d4d8] hover:bg-[#2b2b30]'
    }`}
  >
    {icon}
    {label}
  </button>
);

type Tab = 'general' | 'findings' | 'files';

// ---------------------------------------------------------------- panel

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  item,
  activeTextureIndex,
  onSelectTexture,
  fixContext: baseFixContext,
  onChange,
  onUpdateSlotIndex,
  onRevealPath,
  onContextMenu,
  is3DPreviewOpen,
  onToggle3DPreview,
  textureClipboard,
  onCopyTextures,
}) => {
  const [tab, setTab] = useState<Tab>('general');
  const [copied, setCopied] = useState(false);
  const [reports, setReports] = useState<TextureBudgetReport[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Images being converted to .ytd files (Add, Replace, drops), shown under the texture list.
  const [importing, setImporting] = useState<ImportProgress | null>(null);
  const fixContext: FixContext = { ...baseFixContext, onImportProgress: setImporting };
  // Selected texture rows (by index); the 3D preview shows activeTextureIndex.
  const [selectedTex, setSelectedTex] = useState<Set<number>>(new Set([activeTextureIndex]));
  const [renamingTex, setRenamingTex] = useState<number | null>(null);

  useEffect(() => {
    setReports(null);
    setError(null);
    setSelectedTex(new Set([0]));
    setRenamingTex(null);
  }, [item?.id]);
  // Keep the selection valid when textures are removed elsewhere (Fix buttons, undo...).
  const textureCount = item?.textures.length ?? 0;
  useEffect(() => {
    setSelectedTex((prev) => {
      const next = new Set([...prev].filter((i) => i < textureCount));
      if (next.size === 0 && textureCount > 0) next.add(Math.min(activeTextureIndex, textureCount - 1));
      return next.size === prev.size ? prev : next;
    });
  }, [textureCount, activeTextureIndex]);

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
  const slotInfo = SLOT_INFO.find((s) => s.slot === item.slot);
  const formatName = (fixContext.textureFormat ?? 'bc7').toUpperCase();
  const maxDim = fixContext.maxDim ?? 2048;
  const totalItemSize = item.drawable_file.size_bytes + item.textures.reduce((acc, t) => acc + t.file.size_bytes, 0);
  const activeTex = item.textures[activeTextureIndex] ?? null;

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
  const selection = [...selectedTex].filter((i) => i < item.textures.length).sort((a, b) => a - b);
  const selectedPaths = () => selection.map((i) => item.textures[i].file.path);
  const selectTextures = (next: Set<number>, active: number) => {
    setSelectedTex(next);
    onSelectTexture(active);
  };
  /** Move the selected textures (keeping their order) so they start at insertion point `at`. */
  const moveSelected = (at: number) => {
    const moving = new Set(selection);
    if (moving.size === 0) return;
    const start = [...Array(at).keys()].filter((i) => !moving.has(i)).length;
    const rest = item.textures.filter((_, i) => !moving.has(i));
    const moved = selection.map((i) => item.textures[i]);
    rest.splice(start, 0, ...moved);
    if (rest.every((t, i) => t === item.textures[i])) return;
    const activePath = item.textures[activeTextureIndex]?.file.path;
    set({ textures: rest });
    setSelectedTex(new Set(moved.map((_, k) => start + k)));
    onSelectTexture(Math.max(0, rest.findIndex((t) => t.file.path === activePath)));
  };
  const renameTexture = (index: number, label: string | null) => {
    setRenamingTex(null);
    const tex = item.textures[index];
    if (label === null || !tex) return;
    const next = label.trim() || null;
    if (next === (tex.label ?? null)) return;
    set({ textures: item.textures.map((t, i) => (i === index ? { ...t, label: next } : t)) });
  };
  const nudgeSelected = (delta: -1 | 1) => {
    if (selection.length === 0) return;
    moveSelected(delta < 0 ? Math.max(0, selection[0] - 1) : Math.min(item.textures.length, selection[selection.length - 1] + 2));
  };
  const removeTextures = (paths: string[]) => {
    if (paths.length === 0) return;
    const gone = new Set(paths);
    set({
      textures: item.textures.filter((t) => !gone.has(t.file.path)),
      findings: item.findings.filter((f) => !f.target || !gone.has(f.target)),
    });
    const keep = Math.min(selection[0] ?? 0, item.textures.length - gone.size - 1);
    setSelectedTex(new Set(keep >= 0 ? [keep] : []));
    onSelectTexture(Math.max(0, keep));
  };

  /** Run one texture action per path, one after another, each applied to the latest list. */
  const forTextures = (key: string, paths: string[], action: (path: string) => Promise<void>) =>
    run(key, async () => {
      for (const p of paths) {
        setBusy(`${key}:${p}`);
        try {
          await action(p);
        } catch (err) {
          fixContext.log(`${p.split(/[\\/]/).pop()}: ${String(err)}`, 'error');
        }
      }
    });
  const optimise = (paths: string[]) =>
    forTextures('optimise', paths, async (p) => fixContext.commit(await optimiseTexture(fixContext, item.id, p)));
  const convert = (paths: string[], fmt: string) =>
    forTextures('convert', paths, async (p) => fixContext.commit(await convertTextureFormat(fixContext, item.id, p, fmt)));
  const revert = (paths: string[]) => forTextures('revert', paths, (p) => revertTexture(fixContext, item.id, p));
  const replace = (path: string, newPath?: string) => forTextures('replace', [path], (p) => replaceTexture(fixContext, item.id, p, newPath));
  const busyPath = busy?.includes(':') ? busy.slice(busy.indexOf(':') + 1) : null;

  /** Files dropped from Explorer on the texture list. */
  const dropFiles = (drop: TextureDrop, index: number | null) => {
    if (busy !== null) {
      fixContext.log('Wait for the current texture action to finish, then drop the files again.', 'warn');
      return;
    }
    const tex = index === null ? null : item.textures[index];
    if (drop.kind === 'add') {
      run('add', () => addTexturesTo(fixContext, item.id, drop.paths));
    } else if (tex && drop.kind === 'replace') {
      selectTextures(new Set([index!]), index!);
      replace(tex.file.path, drop.paths[0]);
    } else if (tex && drop.kind === 'link') {
      selectTextures(new Set([index!]), index!);
      run('link', () => linkSourceFile(fixContext, item.id, tex.file.path, drop.paths[0]));
    } else if (drop.kind === 'preview') {
      run('preview', () => setPreviewSource(fixContext, item.id, drop.paths[0]));
    }
  };

  /** Link / bake / unlink entries for a texture's source file. */
  const sourceEntries = (tex: ClothItem['textures'][number]): ContextMenuEntry[] =>
    tex.live_source
      ? [
          {
            label: `Bake ${tex.live_source.split(/[\\/]/).pop()} Now`,
            icon: <Layers className="w-3.5 h-3.5" />,
            disabled: busy !== null,
            onClick: () => forTextures('bake', [tex.file.path], async (p) => fixContext.commit(await bakeSourceFile(fixContext, item.id, p))),
          },
          {
            label: `Open ${tex.live_source.split(/[\\/]/).pop()} Location`,
            icon: <FolderOpen className="w-3.5 h-3.5" />,
            onClick: () => onRevealPath?.(tex.live_source!),
          },
          {
            label: 'Link a Different Source File...',
            icon: <Link2 className="w-3.5 h-3.5" />,
            disabled: busy !== null,
            onClick: () => run('link', () => linkSourceFile(fixContext, item.id, tex.file.path)),
          },
          {
            label: 'Unlink Source File',
            icon: <Unlink className="w-3.5 h-3.5" />,
            onClick: () => run('unlink', () => unlinkSourceFile(fixContext, item.id, tex.file.path)),
          },
        ]
      : [
          {
            label: 'Link Source File (PSD / PDN / Image)...',
            icon: <Link2 className="w-3.5 h-3.5" />,
            disabled: busy !== null,
            onClick: () => run('link', () => linkSourceFile(fixContext, item.id, tex.file.path)),
          },
        ];

  /** The drawable's 3D preview file (not tied to a texture). */
  const previewName = item.preview_source?.split(/[\\/]/).pop() ?? null;
  const pickPreview = () => run('preview', () => setPreviewSource(fixContext, item.id));
  const stopPreview = () => run('preview', () => setPreviewSource(fixContext, item.id, null));
  const previewEntries: ContextMenuEntry[] = item.preview_source
    ? [
        { label: 'Preview a Different File...', icon: <Eye className="w-3.5 h-3.5" />, onClick: pickPreview },
        { label: `Open ${previewName} Location`, icon: <FolderOpen className="w-3.5 h-3.5" />, onClick: () => onRevealPath?.(item.preview_source!) },
        { label: 'Stop 3D Preview', icon: <EyeOff className="w-3.5 h-3.5" />, onClick: stopPreview },
      ]
    : [];

  const openMenu = (e: React.MouseEvent<HTMLElement>, entries: ContextMenuEntry[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    onContextMenu?.(r.left, r.bottom + 2, entries);
  };
  const convertEntries = (paths: () => string[]): ContextMenuEntry[] =>
    TEXTURE_FORMATS.map((f) => ({
      label: `Convert to ${f.label}`,
      icon: <ArrowLeftRight className="w-3.5 h-3.5" />,
      disabled: busy !== null,
      onClick: () => convert(paths(), f.id),
    }));
  const allPaths = () => item.textures.map((t) => t.file.path);

  // Copy / paste textures as linked copies.
  const linkCounts = sharedCounts(fixContext.items);
  const linkCount = (t: ClothItem['textures'][number]) => (t.shared_id ? linkCounts.get(t.shared_id) ?? 0 : 0);
  const clipCount = textureClipboard?.paths.length ?? 0;
  const copyTextures = (paths: string[]) => {
    onCopyTextures?.({ itemId: item.id, paths });
    fixContext.log(`Copied ${paths.length} texture${paths.length === 1 ? '' : 's'}. Right-click another drawable's texture list to paste.`, 'info');
  };
  const pasteEntry = (): ContextMenuEntry[] =>
    textureClipboard && clipCount > 0
      ? [
          {
            label: `Paste ${clipCount} Texture${clipCount === 1 ? '' : 's'} as Linked Copies`,
            icon: <ClipboardPaste className="w-3.5 h-3.5" />,
            disabled: busy !== null,
            onClick: () => run('paste', () => pasteTexturesAsReference(fixContext, textureClipboard, item.id)),
          },
        ]
      : [];
  const textureListMenu = (e: React.MouseEvent) => {
    const entries: ContextMenuEntry[] = [
      ...pasteEntry(),
      {
        label: `Copy All Textures (${item.textures.length})`,
        icon: <Copy className="w-3.5 h-3.5" />,
        disabled: item.textures.length === 0,
        onClick: () => copyTextures(allPaths()),
      },
      { label: 'Add Textures...', icon: <Plus className="w-3.5 h-3.5" />, disabled: busy !== null, onClick: () => run('add', () => addTexturesTo(fixContext, item.id)) },
    ];
    onContextMenu?.(e.clientX, e.clientY, entries);
  };

  const textureMenu = (e: React.MouseEvent, i: number) => {
    const tex = item.textures[i];
    // Actions apply to the whole selection when the row is part of it.
    const rows = selectedTex.has(i) ? selection : [i];
    const paths = rows.map((r) => item.textures[r].file.path);
    const n = rows.length > 1 ? ` (${rows.length})` : '';
    const reverts = rows.filter((r) => item.textures[r].source_path).map((r) => item.textures[r].file.path);
    const entries: ContextMenuEntry[] = [
      { label: 'Rename (F2)', icon: <Pencil className="w-3.5 h-3.5" />, onClick: () => setRenamingTex(i) },
      {
        label: `Replace ${tex.texture_letter.toUpperCase()}...`,
        icon: <Replace className="w-3.5 h-3.5" />,
        disabled: busy !== null,
        onClick: () => replace(tex.file.path),
      },
      { label: 'Preview on 3D Ped', icon: <Eye className="w-3.5 h-3.5" />, onClick: () => onSelectTexture(i) },
      'separator',
      { label: `Copy Texture${n}`, icon: <Copy className="w-3.5 h-3.5" />, onClick: () => copyTextures(paths) },
      ...pasteEntry(),
      ...(linkCount(tex) > 1
        ? [
            {
              label: `Unlink This Copy (${linkCount(tex)} linked)`,
              icon: <Link2Off className="w-3.5 h-3.5" />,
              onClick: () => run('unlink-shared', () => unlinkSharedTexture(fixContext, item.id, tex.file.path)),
            } as ContextMenuEntry,
          ]
        : []),
      'separator',
      ...sourceEntries(tex),
      'separator',
      {
        label: `Optimise${n} (${formatName}, max ${maxDim} px)`,
        icon: <Wand2 className="w-3.5 h-3.5" />,
        disabled: busy !== null,
        onClick: () => optimise(paths),
      },
      ...convertEntries(() => paths),
    ];
    if (reverts.length > 0) {
      entries.push({
        label: `Revert to Original${reverts.length > 1 ? ` (${reverts.length})` : ''}`,
        icon: <RotateCcw className="w-3.5 h-3.5" />,
        disabled: busy !== null,
        onClick: () => revert(reverts),
      });
    }
    entries.push(
      'separator',
      { label: `Move Up${n}`, icon: <ChevronUp className="w-3.5 h-3.5" />, disabled: rows[0] === 0, onClick: () => nudgeSelected(-1) },
      {
        label: `Move Down${n}`,
        icon: <ChevronDown className="w-3.5 h-3.5" />,
        disabled: rows[rows.length - 1] === item.textures.length - 1,
        onClick: () => nudgeSelected(1),
      },
      'separator',
      {
        label: tex.source_path ? 'Open Optimised Copy Location' : 'Open File Location',
        icon: <FolderOpen className="w-3.5 h-3.5" />,
        onClick: () => onRevealPath?.(tex.file.path),
      }
    );
    if (tex.source_path) {
      entries.push({
        label: 'Open Original File Location',
        icon: <FolderOpen className="w-3.5 h-3.5" />,
        onClick: () => onRevealPath?.(tex.source_path!),
      });
    }
    entries.push(
      { label: 'Copy File Path', icon: <Copy className="w-3.5 h-3.5" />, onClick: () => navigator.clipboard.writeText(tex.file.path) },
      'separator',
      { label: `Remove${n} (Del)`, icon: <Trash2 className="w-3.5 h-3.5" />, danger: true, onClick: () => removeTextures(paths) }
    );
    onContextMenu?.(e.clientX, e.clientY, entries);
  };

  const fileEntries: ContextMenuEntry[] = [
    { label: 'Open Drawable Location', icon: <FolderOpen className="w-3.5 h-3.5" />, onClick: () => onRevealPath?.(item.drawable_file.path) },
    { label: 'Copy Drawable Path', icon: <Copy className="w-3.5 h-3.5" />, onClick: () => navigator.clipboard.writeText(item.drawable_file.path) },
    ...(fixContext.projectDir
      ? [
          {
            label: 'Open Project Cache Folder',
            icon: <FolderOpen className="w-3.5 h-3.5" />,
            onClick: () => onRevealPath?.(`${fixContext.projectDir}\\Cache\\drawables`),
          },
        ]
      : []),
  ];

  // ------------------------------------------------------------ header + toolbar

  const header = (
    <div className="px-3 pt-2.5 pb-2 border-b border-[#2d2d32] bg-[#1b1b1e] space-y-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-md bg-[#1d3557] flex items-center justify-center shrink-0">
          {isProp ? <Glasses className="w-4 h-4 text-[#93c5fd]" /> : <Shirt className="w-4 h-4 text-[#93c5fd]" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[13px] font-semibold text-white truncate">{item.label || item.drawable_file.filename}</span>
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
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-[#a1a1aa]">
            <span className="font-mono text-[#60a5fa]">#{String(item.drawable_index).padStart(3, '0')}</span>
            <span>{item.gender === 'male' ? 'Male' : 'Female'}</span>
            <span>{slotInfo ? `${slotInfo.name} (${slotInfo.code})` : 'No component'}</span>
            <span>
              {item.textures.length} texture{item.textures.length === 1 ? '' : 's'}
            </span>
            <span className={totalItemSize > 16 * 1024 * 1024 ? 'text-amber-400 font-semibold' : ''}>{formatSize(totalItemSize)}</span>
            {item.label && <span className="font-mono truncate">{item.drawable_file.filename}</span>}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {onToggle3DPreview && (
          <ToolButton icon={<Box className="w-3.5 h-3.5" />} label="3D Preview" active={is3DPreviewOpen} onClick={onToggle3DPreview} />
        )}
        <ToolButton
          icon={busy?.startsWith('optimise') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
          label="Optimize"
          menu
          disabled={busy !== null || item.textures.length === 0}
          onClick={(e) =>
            openMenu(e, [
              { label: `All textures (${formatName}, max ${maxDim} px)`, icon: <Wand2 className="w-3.5 h-3.5" />, onClick: () => optimise(allPaths()) },
              {
                label: `Selected textures (${selection.length})`,
                icon: <Wand2 className="w-3.5 h-3.5" />,
                disabled: selection.length === 0,
                onClick: () => optimise(selectedPaths()),
              },
            ])
          }
        />
        <ToolButton
          icon={busy?.startsWith('convert') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowLeftRight className="w-3.5 h-3.5" />}
          label="Convert"
          menu
          disabled={busy !== null || item.textures.length === 0}
          onClick={(e) =>
            openMenu(e, [
              ...convertEntries(allPaths).map((entry) =>
                entry === 'separator' ? entry : { ...entry, label: `${entry.label.replace('Convert to', 'All to')}` }
              ),
              'separator',
              ...convertEntries(selectedPaths).map((entry) =>
                entry === 'separator' ? entry : { ...entry, label: `${entry.label.replace('Convert to', `Selected (${selection.length}) to`)}` }
              ),
            ])
          }
        />
        <ToolButton
          icon={busy === 'analyse' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanSearch className="w-3.5 h-3.5" />}
          label="Analyse"
          disabled={busy !== null || item.textures.length === 0}
          title="Read resolution, format and mipmaps of every texture"
          onClick={() =>
            run('analyse', async () => {
              setReports(await tauriInvoke<TextureBudgetReport[]>('analyze_texture_budgets', { paths: allPaths() }));
              setTab('files');
            })
          }
        />
        <ToolButton icon={<FolderOpen className="w-3.5 h-3.5" />} label="Open" menu onClick={(e) => openMenu(e, fileEntries)} />
      </div>
    </div>
  );

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'general', label: 'General' },
    { id: 'findings', label: 'Findings', badge: item.findings.length },
    { id: 'files', label: 'Files' },
  ];
  const tabBar = (
    <div className="flex items-end gap-0.5 px-2 border-b border-[#2d2d32] bg-[#1b1b1e]">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => setTab(t.id)}
          className={`px-3 py-1.5 text-[11px] font-medium border-b-2 -mb-px flex items-center gap-1.5 ${
            tab === t.id ? 'border-[#3b82f6] text-white' : 'border-transparent text-[#a1a1aa] hover:text-white'
          }`}
        >
          {t.label}
          {!!t.badge && (
            <span className="min-w-[16px] px-1 rounded-full bg-red-600/80 text-white text-[9px] font-semibold leading-[15px] text-center">
              {t.badge}
            </span>
          )}
        </button>
      ))}
    </div>
  );

  // ------------------------------------------------------------ general tab

  const identity = (
    <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
      <Field label="Name" hint="Shown in the list instead of the file name. Not exported.">
        <CommitInput value={item.label} placeholder={item.drawable_file.filename} onCommit={(label) => set({ label })} />
      </Field>
      <Field label="Gender">
        <select
          value={item.gender}
          onChange={(e) => set({ gender: e.target.value as PedGender, findings: item.findings.filter((f) => f.code !== 'gender_guessed') })}
          className={inputCls}
        >
          <option value="male">Male (mp_m_freemode_01)</option>
          <option value="female">Female (mp_f_freemode_01)</option>
        </select>
      </Field>
      <Field label="Drawable type">
        <select value={item.slot} onChange={(e) => set({ slot: e.target.value as ComponentSlot })} className={inputCls}>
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
      </Field>
      <Field label="Position (slot number)">
        <SlotIndexInput value={item.drawable_index} onCommit={(val) => onUpdateSlotIndex(item.id, val)} className={`${inputCls} font-mono`} />
      </Field>
      {!isProp && (
        <Field label="Body type">
          <div className="flex bg-[#18181b] border border-[#3f3f46] rounded p-0.5 text-[11px]">
            {[
              { v: 'u', label: 'Normal (_u)', hint: 'Standard clothing; textures use _uni' },
              { v: 'r', label: 'Skin (_r)', hint: 'Shows skin; textures use _whi and follow skin tone' },
            ].map((o) => (
              <button
                key={o.v}
                onClick={() => set({ model_variation: o.v })}
                title={o.hint}
                className={`flex-1 px-1.5 py-0.5 rounded ${item.model_variation === o.v ? 'bg-[#3b82f6] text-white' : 'text-[#a1a1aa] hover:text-white'}`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </Field>
      )}
      {!isProp && (
        <Field label="First-person model">
          <div className="flex gap-1 min-w-0">
            <div className={`${inputCls} truncate font-mono text-[10px] text-[#a1a1aa]`} title={item.first_person_path ?? undefined}>
              {item.first_person_path?.split(/[\\/]/).pop() ?? 'None'}
            </div>
            <button
              onClick={() =>
                run('fp', async () => {
                  const [p] = await tauriInvoke<string[]>('pick_files', { kind: 'ydd' });
                  if (p) await fixContext.commit((items) => items.map((i) => (i.id === item.id ? { ...i, first_person_path: p } : i)));
                })
              }
              className="px-2 rounded bg-[#27272a] hover:bg-[#323238] text-[#d4d4d8] text-[11px] shrink-0"
            >
              Select...
            </button>
            {item.first_person_path && (
              <button
                onClick={() => set({ first_person_path: null })}
                className="px-1.5 rounded bg-[#27272a] hover:bg-[#323238] text-[#d4d4d8] shrink-0"
                title="Use the normal model in first person"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </Field>
      )}
    </div>
  );

  const textureCard = (
    <Card
      title={`Textures (${item.textures.length})`}
      className="min-h-[220px] flex-1"
      right={
        <span className="text-[10px] text-[#71717a]">
          {selection.length > 1 ? `${selection.length} selected · ` : ''}Drag to reorder (sets the letters)
        </span>
      }
    >
      <TextureList
        textures={item.textures}
        activeIndex={activeTextureIndex}
        selected={selectedTex}
        onSelect={selectTextures}
        onMoveSelected={moveSelected}
        onRowContextMenu={textureMenu}
        onRemoveSelected={() => removeTextures(selectedPaths())}
        renamingIndex={renamingTex}
        onRenameStart={setRenamingTex}
        onRenameEnd={renameTexture}
        busyPath={busyPath}
        onDropFiles={dropFiles}
        importing={importing}
        onBackgroundContextMenu={textureListMenu}
        linkCount={linkCount}
      />
      {item.preview_source && (
        <div className="flex items-center gap-1.5 px-2 py-1 border-t border-[#2d2d32] text-[10px] bg-sky-500/5">
          <Eye className="w-3 h-3 text-sky-400 shrink-0" />
          <span className="text-[#a1a1aa] shrink-0">3D preview:</span>
          <span className="text-sky-300 font-mono truncate" title={item.preview_source}>
            {previewName}
          </span>
          <div className="flex-1" />
          <button onClick={stopPreview} className="px-1.5 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31] shrink-0" title="Stop the 3D preview">
            Stop
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-0.5 px-1.5 py-1 border-t border-[#2d2d32]">
        <FooterButton icon={<Plus className="w-3.5 h-3.5" />} label="Add" onClick={() => run('add', () => addTexturesTo(fixContext, item.id))} disabled={busy !== null} />
        <FooterButton
          icon={<SquareDashed className="w-3.5 h-3.5" />}
          label="Dummy"
          title="Add a dummy texture: a placeholder that keeps its letter taken in the export"
          onClick={() => run('dummy', () => addDummyTextures(fixContext, item.id))}
          disabled={busy !== null}
        />
        <FooterButton
          icon={<Trash2 className="w-3.5 h-3.5" />}
          label={selection.length > 1 ? `Remove (${selection.length})` : 'Remove'}
          danger
          disabled={selection.length === 0}
          onClick={() => removeTextures(selectedPaths())}
        />
        <FooterButton
          icon={<Wand2 className="w-3.5 h-3.5" />}
          label={selection.length > 1 ? `Optimize (${selection.length})` : 'Optimize'}
          disabled={selection.length === 0 || busy !== null}
          title={`Max ${maxDim} px, ${formatName}, regenerate mipmaps`}
          onClick={() => optimise(selectedPaths())}
        />
        <FooterButton
          icon={<ArrowLeftRight className="w-3.5 h-3.5" />}
          label="Convert"
          disabled={selection.length === 0 || busy !== null}
          onClick={(e) => openMenu(e, convertEntries(selectedPaths))}
        />
        {selection.some((i) => item.textures[i].source_path) && (
          <FooterButton
            icon={<RotateCcw className="w-3.5 h-3.5" />}
            label="Revert"
            disabled={busy !== null}
            onClick={() => revert(selection.filter((i) => item.textures[i].source_path).map((i) => item.textures[i].file.path))}
          />
        )}
        <FooterButton icon={<ChevronUp className="w-3.5 h-3.5" />} label="" title="Move up" disabled={selection.length === 0 || selection[0] === 0} onClick={() => nudgeSelected(-1)} />
        <FooterButton
          icon={<ChevronDown className="w-3.5 h-3.5" />}
          label=""
          title="Move down"
          disabled={selection.length === 0 || selection[selection.length - 1] === item.textures.length - 1}
          onClick={() => nudgeSelected(1)}
        />
        <FooterButton
          icon={busy?.startsWith('bake') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
          label="Source"
          title="Link a .psd, .pdn or image to this texture and bake it into the texture when you choose (and before export)"
          disabled={!activeTex}
          onClick={(e) => activeTex && openMenu(e, sourceEntries(activeTex))}
        />
        <FooterButton
          icon={<Eye className="w-3.5 h-3.5" />}
          label="3D Preview"
          title="Show a .psd, .pdn or image on this drawable in the 3D viewport, without linking it to a texture. It updates each time you save it."
          onClick={(e) => (item.preview_source ? openMenu(e, previewEntries) : pickPreview())}
        />
        <div className="flex-1" />
        <FooterButton
          icon={<FolderOpen className="w-3.5 h-3.5" />}
          label="Open..."
          disabled={!activeTex}
          onClick={() => activeTex && onRevealPath?.(activeTex.file.path)}
        />
      </div>
    </Card>
  );

  const options = (
    <Card title="Options" className="self-start w-full">
      <div className="p-3 space-y-3">
        <Field label="Audio preset">
          <AudioPresetSelect value={item.audio} onChange={(audio) => set({ audio })} />
        </Field>
        <div className="space-y-1.5">
          {!isProp && <Slider label="High heels" value={item.expression_mods[4]} min={0} max={1} step={0.01} onCommit={(v) => setMod(4, v)} />}
          {item.slot === 'hair' && <Slider label="Hair shrink" value={item.expression_mods[2]} min={0} max={0.5} step={0.005} onCommit={(v) => setMod(2, v)} />}
          {isProp && <Slider label="Hair under prop" value={item.expression_mods[0]} min={-1} max={0} step={0.01} onCommit={(v) => setMod(0, v)} />}
        </div>
        {isProp && (
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#71717a] mb-1">Render</div>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {RENDER_FLAGS.map((f) => (
                <label key={f.bit} className="flex items-center gap-1 text-[11px] text-[#d4d4d8]">
                  <input
                    type="checkbox"
                    checked={(item.render_flags & f.bit) !== 0}
                    onChange={(e) => set({ render_flags: e.target.checked ? item.render_flags | f.bit : item.render_flags & ~f.bit })}
                  />
                  {f.name.replace('PRF_', '')}
                </label>
              ))}
            </div>
          </div>
        )}
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#71717a] mb-1">
            Behaviour flags <span className="font-mono normal-case">({item.flags})</span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1">
            {DRAWABLE_FLAGS.map((f) => (
              <label key={f.bit} className="flex items-center gap-1.5 text-[11px] text-[#d4d4d8] min-w-0" title={f.hint}>
                <input
                  type="checkbox"
                  checked={(item.flags & f.bit) !== 0}
                  onChange={(e) => set({ flags: e.target.checked ? item.flags | f.bit : item.flags & ~f.bit })}
                />
                <span className="truncate">{f.hint}</span>
              </label>
            ))}
          </div>
        </div>
        <details className="text-[11px]">
          <summary className="cursor-pointer text-[#a1a1aa] hover:text-white">More options</summary>
          <div className="mt-2 space-y-1">
            <div className="text-[10px] text-[#71717a]">Raw expression mods (advanced)</div>
            <div className="grid grid-cols-5 gap-1">
              {item.expression_mods.map((v, i) => (
                <CommitInput
                  key={i}
                  value={String(v)}
                  onCommit={(s) => {
                    const n = parseFloat(s);
                    if (!isNaN(n)) setMod(i, n);
                  }}
                  className="font-mono text-center px-1"
                />
              ))}
            </div>
          </div>
        </details>
      </div>
    </Card>
  );

  const general = (
    <div className="grid grid-cols-1 @3xl:grid-cols-[minmax(0,1fr)_minmax(240px,320px)] gap-3 p-3 min-h-full">
      <div className="flex flex-col gap-3 min-w-0">
        {item.reserved && (
          <div className="flex items-start gap-2 px-3 py-2 rounded border border-dashed border-[#52525b] bg-[#232327] text-[11px] text-[#a1a1aa]">
            <SquareDashed className="w-4 h-4 shrink-0 text-[#a1a1aa]" />
            <span>
              <span className="text-[#e4e4e7] font-medium">Dummy slot.</span> An invisible placeholder that keeps #
              {String(item.drawable_index).padStart(3, '0')} taken in the export, so the drawables after it keep their numbers.
            </span>
          </div>
        )}
        {identity}
        {textureCard}
      </div>
      {options}
    </div>
  );

  // ------------------------------------------------------------ findings tab

  const groups = item.findings.reduce<Map<FindingCode, Finding[]>>((m, f) => m.set(f.code, [...(m.get(f.code) ?? []), f]), new Map());
  const findings = (
    <div className="p-3 space-y-2.5">
      {item.findings.length === 0 && (
        <div className="flex items-center gap-2 text-[12px] text-emerald-400 p-3 bg-emerald-950/30 border border-emerald-900/50 rounded">
          <Check className="w-4 h-4" /> No findings for this drawable.
        </div>
      )}
      {[...groups.entries()].map(([code, list]) => (
        <div key={code} className="border border-[#3a2a2c] rounded-md bg-[#221a1c]">
          <div className="flex items-center gap-2 px-3 py-1.5 border-b border-[#3a2a2c]">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            <span className="text-[11px] font-semibold text-[#fecaca]">{FINDING_TITLES[code] ?? code}</span>
            <span className="text-[10px] text-[#a1a1aa]">{list.length}</span>
          </div>
          {list.map((f, idx) => {
            const actions = fixesFor(item, f, fixContext);
            return (
              <div key={idx} className="px-3 py-2 flex flex-wrap items-center gap-2 border-b border-[#2d2224] last:border-b-0">
                <span className="flex-1 min-w-[180px] text-[11px] text-[#e4e4e7]">{f.message}</span>
                {actions.map((a) => {
                  const key = `${code}-${idx}-${a.label}`;
                  return (
                    <button
                      key={a.label}
                      disabled={busy !== null}
                      onClick={() => run(key, a.run)}
                      className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium disabled:opacity-50 ${
                        a.danger ? 'bg-red-900/60 hover:bg-red-800 text-red-100' : 'bg-[#3b82f6]/30 hover:bg-[#3b82f6]/50 text-blue-100'
                      }`}
                    >
                      {busy === key ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
                      {a.label}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );

  // ------------------------------------------------------------ files tab

  const pathBox = (label: string, path: string | null | undefined) =>
    path ? (
      <Field label={label}>
        <div
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onContextMenu?.(e.clientX, e.clientY, [
              { label: 'Open File Location', icon: <FolderOpen className="w-3.5 h-3.5" />, onClick: () => onRevealPath?.(path) },
              { label: 'Copy File Path', icon: <Copy className="w-3.5 h-3.5" />, onClick: () => navigator.clipboard.writeText(path) },
            ]);
          }}
          className="bg-[#18181b] border border-[#2d2d32] rounded p-2 text-[10px] font-mono text-[#a1a1aa] break-all select-all cursor-context-menu"
        >
          {path}
        </div>
      </Field>
    ) : null;
  const files = (
    <div className="p-3 space-y-3">
      <div className="grid grid-cols-2 @xl:grid-cols-4 gap-3">
        <Field label="Total size">
          <span className={`font-mono text-[12px] ${totalItemSize > 16 * 1024 * 1024 ? 'text-amber-400 font-semibold' : 'text-[#e4e4e7]'}`}>
            {formatSize(totalItemSize)}
          </span>
        </Field>
        <Field label="Drawable">
          <span className="font-mono text-[12px] text-[#e4e4e7]">{formatSize(item.drawable_file.size_bytes)}</span>
        </Field>
        <Field label="Name hash" hint="JOAAT of the file name without extension">
          <span className="font-mono text-[12px] text-[#60a5fa]">{item.drawable_file.joaat_hex}</span>
        </Field>
        <Field label="Export name">
          <span className="font-mono text-[12px] text-[#e4e4e7] truncate">{item.drawable_file.filename}</span>
        </Field>
      </div>
      {pathBox('Drawable file', item.drawable_file.path)}
      {pathBox('First-person model', item.first_person_path)}
      <Card
        title="Texture analysis"
        right={
          <button
            disabled={busy !== null || item.textures.length === 0}
            onClick={() => run('analyse', async () => setReports(await tauriInvoke<TextureBudgetReport[]>('analyze_texture_budgets', { paths: allPaths() })))}
            className="flex items-center gap-1 text-[10px] text-[#60a5fa] hover:text-white disabled:opacity-40"
          >
            {busy === 'analyse' ? <Loader2 className="w-3 h-3 animate-spin" /> : <ScanSearch className="w-3 h-3" />}
            {reports ? 'Analyse again' : 'Analyse'}
          </button>
        }
      >
        <div className="p-2 space-y-1.5">
          {!reports && <div className="text-[11px] text-[#71717a] p-1">Read the resolution, pixel format and mipmaps of every texture.</div>}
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
        </div>
      </Card>
    </div>
  );

  return (
    <div className="@container h-full w-full bg-[#1e1e21] flex flex-col select-none text-[12px] min-w-0">
      {header}
      {tabBar}
      {error && <div className="px-3 py-1.5 text-[11px] text-red-400 break-words bg-red-950/30 border-b border-red-900/40">{error}</div>}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {tab === 'general' && general}
        {tab === 'findings' && findings}
        {tab === 'files' && files}
      </div>
    </div>
  );
};
