import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ClipboardPaste, Copy, CopyPlus, FolderOpen, Glasses, Hash, Search, Shirt, SquareDashed, Trash2, UserPlus, Users } from 'lucide-react';
import { ClothItem, ComponentSlot, PedGender, SLOT_INFO } from '../types/cloth';
import { ContextMenuEntry } from './ContextMenu';

export type FilterMode = 'all' | 'conflicts' | 'warnings';
export type SelectMode = 'single' | 'toggle' | 'range';

interface DrawableListProps {
  items: ClothItem[]; // already filtered by search / filter mode
  hasProject: boolean;
  onCreateProject: () => void;
  totalCount: number;
  conflictCount: number;
  findingCount: number;
  selectedId: string | null;
  selectedIds: Set<string>;
  onSelect: (id: string, mode: SelectMode, orderedIds: string[]) => void;
  onAdd: (gender: 'male' | 'female') => void;
  onRemove: () => void;
  onImportFolder: () => void;
  projectDir?: string | null;
  onRevealPath?: (path: string) => void;
  onChangeGender?: (item: ClothItem, gender: PedGender) => void;
  onContextMenu?: (x: number, y: number, items: ContextMenuEntry[]) => void;
  /** Copy a drawable to a new slot at the end of its component. */
  onDuplicate?: (item: ClothItem) => void;
  /** Copy every texture of a drawable, to paste as linked copies. */
  onCopyAllTextures?: (item: ClothItem) => void;
  /** Paste the copied textures onto a drawable as linked copies. */
  onPasteTextures?: (item: ClothItem) => void;
  /** How many textures are copied (0 hides Paste). */
  clipboardCount?: number;
  /** Add a dummy slot at the end of a component. */
  onAddDummy?: (gender: PedGender, slot: ComponentSlot) => void;
  /** New order (top to bottom) of drawables of one ped and component. */
  onReorder?: (orderedIds: string[]) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  filterMode: FilterMode;
  onFilterModeChange: (m: FilterMode) => void;
}

const PEDS: { gender: PedGender; label: string; colour: string }[] = [
  { gender: 'male', label: 'mp_m_freemode_01', colour: 'text-[#60a5fa]' },
  { gender: 'female', label: 'mp_f_freemode_01', colour: 'text-[#f472b6]' },
];

const statusDot = (item: ClothItem) =>
  item.status === 'conflict'
    ? 'bg-red-500'
    : item.status === 'missing_textures'
    ? 'bg-amber-500'
    : item.status === 'warning'
    ? 'bg-amber-300'
    : 'bg-emerald-500';

export const DrawableList: React.FC<DrawableListProps> = ({
  items,
  hasProject,
  onCreateProject,
  totalCount,
  conflictCount,
  findingCount,
  selectedId,
  selectedIds,
  onSelect,
  onAdd,
  onRemove,
  onImportFolder,
  projectDir,
  onRevealPath,
  onChangeGender,
  onContextMenu,
  onDuplicate,
  onCopyAllTextures,
  onPasteTextures,
  clipboardCount = 0,
  onAddDummy,
  onReorder,
  searchQuery,
  onSearchChange,
  filterMode,
  onFilterModeChange,
}) => {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // ped -> slot groups, in game order; unknown items at the end of each ped.
  const groups = useMemo(
    () =>
      PEDS.map((ped) => {
        const pedItems = items.filter((i) => i.gender === ped.gender);
        const slots = [...SLOT_INFO.map((s) => ({ slot: s.slot, title: `${s.code} · ${s.name}` })), { slot: 'unknown' as const, title: 'Unrecognised' }]
          .map((s) => ({
            ...s,
            // Slot-number order, which is the export order.
            items: pedItems
              .filter((i) => i.slot === s.slot)
              .sort((a, b) => a.drawable_index - b.drawable_index || a.id.localeCompare(b.id)),
          }))
          .filter((s) => s.items.length > 0);
        return { ...ped, count: pedItems.length, slots };
      }),
    [items]
  );

  // Visible order, for Shift-click range selection.
  const orderedIds = useMemo(() => {
    const ids: string[] = [];
    for (const ped of groups) {
      if (collapsed.has(ped.gender)) continue;
      for (const s of ped.slots) if (!collapsed.has(`${ped.gender}:${s.slot}`)) ids.push(...s.items.map((i) => i.id));
    }
    return ids;
  }, [groups, collapsed]);

  // Drag a row up or down within its component to reorder (renumbers the drawables).
  const dragRef = useRef<{ id: string; group: string; x: number; y: number; dragging: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const [dropAt, setDropAt] = useState<{ group: string; index: number } | null>(null);
  /** Insertion point (0..rows) in a group's rows for a pointer at `y`. */
  const insertionAt = (group: string, y: number) => {
    const rows = listRef.current?.querySelectorAll<HTMLElement>(`[data-group="${CSS.escape(group)}"] [data-item-id]`) ?? [];
    let k = 0;
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      if (y < r.top + r.height / 2) return k;
      k++;
    }
    return k;
  };
  const startDrag = (e: React.PointerEvent, item: ClothItem) => {
    if (e.button !== 0 || !onReorder || item.slot === 'unknown') return;
    dragRef.current = { id: item.id, group: `${item.gender}:${item.slot}`, x: e.clientX, y: e.clientY, dragging: false };
    const move = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.dragging && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 4) d.dragging = true;
      if (!d.dragging) return;
      setDropAt({ group: d.group, index: insertionAt(d.group, ev.clientY) });
      const box = listRef.current?.getBoundingClientRect();
      if (box && ev.clientY < box.top + 16) listRef.current!.scrollTop -= 8;
      else if (box && ev.clientY > box.bottom - 16) listRef.current!.scrollTop += 8;
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      const d = dragRef.current;
      dragRef.current = null;
      setDropAt(null);
      if (!d?.dragging) return;
      // Swallow the click that ends the drag (it fires before this timeout).
      suppressClickRef.current = true;
      setTimeout(() => (suppressClickRef.current = false), 0);
      const [gender, slot] = d.group.split(':');
      const group = groups.find((p) => p.gender === gender)?.slots.find((s) => s.slot === slot);
      if (!group) return;
      const ids = group.items.map((i) => i.id);
      const from = ids.indexOf(d.id);
      let to = insertionAt(d.group, ev.clientY);
      if (from < 0) return;
      if (to > from) to--;
      if (to === from) return;
      ids.splice(from, 1);
      ids.splice(to, 0, d.id);
      onReorder?.(ids);
    };
    const cancel = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      dragRef.current = null;
      setDropAt(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };

  // Keyboard: Up / Down / Home / End move the selection, with Shift to extend it.
  const listRef = useRef<HTMLDivElement>(null);
  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (orderedIds.length === 0) return;
    const cur = selectedId ? orderedIds.indexOf(selectedId) : -1;
    let next: number;
    if (e.key === 'ArrowDown') next = cur < 0 ? 0 : Math.min(orderedIds.length - 1, cur + 1);
    else if (e.key === 'ArrowUp') next = cur < 0 ? orderedIds.length - 1 : Math.max(0, cur - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = orderedIds.length - 1;
    else if (e.key === 'Delete' && (selectedId || selectedIds.size > 0)) {
      e.preventDefault();
      onRemove();
      return;
    } else return;
    e.preventDefault();
    onSelect(orderedIds[next], e.shiftKey ? 'range' : 'single', orderedIds);
  };
  useEffect(() => {
    if (!selectedId) return;
    listRef.current
      ?.querySelector(`[data-item-id="${CSS.escape(selectedId)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  const removeCount = selectedIds.size > 0 ? selectedIds.size : selectedId ? 1 : 0;
  const chip = (mode: FilterMode, label: string, active: string) => (
    <button
      onClick={() => onFilterModeChange(mode)}
      className={`px-1.5 py-0.5 rounded ${filterMode === mode ? active : 'text-[#a1a1aa] hover:text-white'}`}
    >
      {label}
    </button>
  );

  return (
    <div className="h-full flex flex-col bg-[#1b1b1e] text-[12px] min-w-0">
      {/* Group-box header, like Durty's "Drawables" box */}
      <div className="px-2.5 pt-2 pb-1.5 border-b border-[#2d2d32] space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#a1a1aa] uppercase tracking-wider">Drawables</span>
          <span className="font-mono text-[10px] text-[#71717a]">
            {items.length === totalCount ? totalCount : `${items.length} / ${totalCount}`}
          </span>
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-[#71717a]" />
          <input
            type="text"
            placeholder="Filter name, number, hash..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full bg-[#252528] border border-[#38383e] rounded pl-7 pr-2 py-1 text-[11px] text-white placeholder-[#71717a] focus:outline-none focus:border-[#3b82f6]"
          />
        </div>
        <div className="flex items-center bg-[#252528] rounded border border-[#38383e] p-0.5 text-[10px] w-fit">
          {chip('all', 'All', 'bg-[#3b82f6] text-white')}
          {chip('conflicts', `Conflicts ${conflictCount}`, 'bg-red-600 text-white')}
          {chip('warnings', `Findings ${findingCount}`, 'bg-amber-600 text-white')}
        </div>
      </div>

      {/* List */}
      <div
        ref={listRef}
        tabIndex={0}
        onKeyDown={onListKeyDown}
        className="flex-1 overflow-y-auto py-1 select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#3b82f6]/60"
      >
        {!hasProject ? (
          <div className="p-4 text-center text-[#71717a] space-y-3">
            <p className="text-[11px] leading-relaxed">Create or open a WardrobeV project before importing clothing assets.</p>
            <button onClick={onCreateProject} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[11px] font-medium">
              <FolderOpen className="w-3.5 h-3.5" /> Setup Project
            </button>
          </div>
        ) : totalCount === 0 ? (
          <div className="p-4 text-center text-[#71717a] space-y-3">
            <p className="text-[11px] leading-relaxed">No drawables yet. Add .ydd files for a ped, or import a whole folder.</p>
            <button onClick={onImportFolder} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#2b2b30] hover:bg-[#38383f] text-[#e4e4e7] border border-[#3f3f46] text-[11px]">
              <FolderOpen className="w-3.5 h-3.5" /> Import Folder
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="p-4 text-center text-[11px] text-[#71717a]">Nothing matches the filter.</div>
        ) : (
          groups.map((ped) =>
            ped.count === 0 ? null : (
              <div key={ped.gender}>
                <button
                  onClick={() => toggle(ped.gender)}
                  className="w-full flex items-center gap-1 px-2 py-1 hover:bg-[#25252a] text-[#d4d4d8]"
                >
                  {collapsed.has(ped.gender) ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  <span className={`font-mono text-[11px] font-semibold ${ped.colour}`}>{ped.label}</span>
                  <span className="ml-auto font-mono text-[10px] text-[#71717a]">{ped.count}</span>
                </button>
                {!collapsed.has(ped.gender) &&
                  ped.slots.map((s) => {
                    const key = `${ped.gender}:${s.slot}`;
                    const nextNumber = String(Math.max(...s.items.map((i) => i.drawable_index)) + 1).padStart(3, '0');
                    return (
                      <div key={key} data-group={key}>
                        <button
                          onClick={() => toggle(key)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (s.slot === 'unknown' || !onAddDummy) return;
                            onContextMenu?.(e.clientX, e.clientY, [
                              {
                                label: `Add Dummy Slot (#${nextNumber})`,
                                icon: <SquareDashed className="w-3.5 h-3.5" />,
                                onClick: () => onAddDummy(ped.gender, s.slot),
                              },
                            ]);
                          }}
                          className="w-full flex items-center gap-1 pl-5 pr-2 py-0.5 hover:bg-[#25252a] text-[#a1a1aa]"
                        >
                          {collapsed.has(key) ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          <span className="text-[11px] truncate">{s.title}</span>
                          <span className="ml-auto font-mono text-[10px] text-[#71717a]">{s.items.length}</span>
                        </button>
                        {!collapsed.has(key) &&
                          s.items.map((item, rowIndex) => {
                            const isActive = item.id === selectedId;
                            const isChecked = selectedIds.has(item.id);
                            const Icon = item.reserved ? SquareDashed : item.slot.startsWith('prop_') ? Glasses : Shirt;
                            const dropLine =
                              dropAt?.group === key && (dropAt.index === rowIndex || (dropAt.index === s.items.length && rowIndex === s.items.length - 1))
                                ? dropAt.index === rowIndex
                                  ? 'shadow-[inset_0_2px_0_#3b82f6]'
                                  : 'shadow-[inset_0_-2px_0_#3b82f6]'
                                : '';
                            return (
                              <div
                                key={item.id}
                                data-item-id={item.id}
                                onPointerDown={(e) => startDrag(e, item)}
                                onClick={(e) => {
                                  if (suppressClickRef.current) {
                                    suppressClickRef.current = false;
                                    return;
                                  }
                                  onSelect(item.id, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single', orderedIds);
                                }}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (!selectedIds.has(item.id)) onSelect(item.id, 'single', orderedIds);
                                  const entries: ContextMenuEntry[] = [
                                    {
                                      label: 'Open File Location',
                                      icon: <FolderOpen className="w-3.5 h-3.5" />,
                                      onClick: () => onRevealPath?.(item.drawable_file.path),
                                    },
                                  ];
                                  if (projectDir) {
                                    entries.push({
                                      label: 'Open Project Cache Folder',
                                      icon: <FolderOpen className="w-3.5 h-3.5" />,
                                      onClick: () => onRevealPath?.(`${projectDir}\\Cache\\drawables`),
                                    });
                                  }
                                  entries.push(
                                    {
                                      label: 'Copy File Path',
                                      icon: <Copy className="w-3.5 h-3.5" />,
                                      onClick: () => navigator.clipboard.writeText(item.drawable_file.path),
                                    },
                                    {
                                      label: `Copy JOAAT (${item.drawable_file.joaat_hex})`,
                                      icon: <Hash className="w-3.5 h-3.5" />,
                                      onClick: () => navigator.clipboard.writeText(item.drawable_file.joaat_hex),
                                    },
                                    'separator'
                                  );
                                  if (onCopyAllTextures && item.textures.length > 0) {
                                    entries.push({
                                      label: `Copy All Textures (${item.textures.length})`,
                                      icon: <Copy className="w-3.5 h-3.5" />,
                                      onClick: () => onCopyAllTextures(item),
                                    });
                                  }
                                  if (onPasteTextures && clipboardCount > 0) {
                                    entries.push({
                                      label: `Paste ${clipboardCount} Texture${clipboardCount === 1 ? '' : 's'} as Linked Copies`,
                                      icon: <ClipboardPaste className="w-3.5 h-3.5" />,
                                      onClick: () => onPasteTextures(item),
                                    });
                                  }
                                  if (onCopyAllTextures) entries.push('separator');
                                  if (item.slot !== 'unknown') {
                                    const end = String(Math.max(...s.items.map((i) => i.drawable_index)) + 1).padStart(3, '0');
                                    if (onDuplicate && !item.reserved) {
                                      entries.push({
                                        label: `Duplicate to New Slot (#${end})`,
                                        icon: <CopyPlus className="w-3.5 h-3.5" />,
                                        onClick: () => onDuplicate(item),
                                      });
                                    }
                                    if (onAddDummy) {
                                      entries.push({
                                        label: `Add Dummy Slot (#${end})`,
                                        icon: <SquareDashed className="w-3.5 h-3.5" />,
                                        onClick: () => onAddDummy(item.gender, item.slot),
                                      });
                                    }
                                    entries.push('separator');
                                  }
                                  entries.push(
                                    {
                                      label: item.gender === 'male' ? 'Switch Ped to Female' : 'Switch Ped to Male',
                                      icon: <Users className="w-3.5 h-3.5" />,
                                      onClick: () => onChangeGender?.(item, item.gender === 'male' ? 'female' : 'male'),
                                    },
                                    'separator',
                                    {
                                      label: 'Remove from Project',
                                      icon: <Trash2 className="w-3.5 h-3.5" />,
                                      danger: true,
                                      onClick: onRemove,
                                    }
                                  );
                                  onContextMenu?.(e.clientX, e.clientY, entries);
                                }}
                                title={item.drawable_file.path}
                                className={`flex items-center gap-1.5 pl-9 pr-2 py-[3px] cursor-pointer ${dropLine} ${
                                  isActive
                                    ? 'bg-[#264f78] text-white'
                                    : isChecked
                                    ? 'bg-[#222a36] text-[#e4e4e7]'
                                    : 'hover:bg-[#202024] text-[#d4d4d8]'
                                }`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDot(item)}`} />
                                <Icon className="w-3 h-3 shrink-0 text-[#71717a]" />
                                <span className="font-mono text-[11px] text-[#71717a] shrink-0">#{String(item.drawable_index).padStart(3, '0')}</span>
                                <span className={`truncate text-[11px] ${item.reserved ? 'italic text-[#8b8b93]' : ''}`}>
                                  {item.reserved ? item.label || 'Dummy slot' : item.label || item.drawable_file.filename}
                                </span>
                                <span className="ml-auto flex items-center gap-1 shrink-0">
                                  {item.first_person_path && <span className="text-[9px] px-1 rounded bg-[#27272a] text-[#a1a1aa]">1P</span>}
                                  <span className="font-mono text-[10px] text-[#71717a]" title="Textures">
                                    {item.textures.length}
                                  </span>
                                </span>
                              </div>
                            );
                          })}
                      </div>
                    );
                  })}
              </div>
            )
          )
        )}
      </div>

      {/* Action strip under the list */}
      <div className="flex items-center gap-1 p-1.5 border-t border-[#2d2d32] bg-[#1e1e21]">
        <button
          onClick={() => onAdd('male')}
          disabled={!hasProject}
          className="flex-1 flex items-center justify-center gap-1 px-1.5 py-1 rounded hover:bg-[#2b2b30] text-[#d4d4d8] text-[11px] disabled:opacity-40 disabled:cursor-not-allowed"
          title={hasProject ? 'Add drawables for mp_m_freemode_01' : 'Create or open a project first'}
        >
          <UserPlus className="w-3.5 h-3.5 text-[#60a5fa]" /> Male
        </button>
        <button
          onClick={() => onAdd('female')}
          disabled={!hasProject}
          className="flex-1 flex items-center justify-center gap-1 px-1.5 py-1 rounded hover:bg-[#2b2b30] text-[#d4d4d8] text-[11px] disabled:opacity-40 disabled:cursor-not-allowed"
          title={hasProject ? 'Add drawables for mp_f_freemode_01' : 'Create or open a project first'}
        >
          <UserPlus className="w-3.5 h-3.5 text-[#f472b6]" /> Female
        </button>
        <button
          onClick={onRemove}
          disabled={removeCount === 0}
          className="flex-1 flex items-center justify-center gap-1 px-1.5 py-1 rounded hover:bg-red-900/50 text-[#d4d4d8] text-[11px] disabled:opacity-40 disabled:hover:bg-transparent"
          title="Remove the selected drawables from the project (files are not deleted)"
        >
          <Trash2 className="w-3.5 h-3.5" /> Remove{removeCount > 1 ? ` ${removeCount}` : ''}
        </button>
      </div>
    </div>
  );
};
