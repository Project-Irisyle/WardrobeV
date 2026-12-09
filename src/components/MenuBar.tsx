import React, { useState } from 'react';
import { FolderOpen, ArrowUpDown, Download, CheckCircle, Eye, ExternalLink, Wand2, Shirt, Feather, FolderGit2 } from 'lucide-react';

export type Workspace = 'clothing' | 'tattoos';

interface MenuEntry {
  label: string;
  shortcut?: string;
  onClick: () => void;
  danger?: boolean;
  hidden?: boolean;
  disabled?: boolean;
}
type MenuItem = MenuEntry | 'separator';

interface MenuBarProps {
  projectTitle: string;
  hasProject: boolean;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  workspace: Workspace;
  onWorkspaceChange: (w: Workspace) => void;
  tattooCount: number;
  onNewProject: () => void;
  onOpenProject: () => void;
  onCloneProject: () => void;
  onConvertGrzyProject: () => void;
  onSaveProject: () => void;
  onSaveProjectAs: () => void;
  onOpenFolder: () => void;
  onImportResource: () => void;
  onAddDrawables: (gender: 'male' | 'female') => void;
  onAutoReindex: () => void;
  onValidate: () => void;
  onFixAll: () => void;
  onExport: () => void;
  onExportFiveM: () => void;
  onExportDLC: () => void;
  onOpenJoaat: () => void;
  onOpenGameSetup: () => void;
  onOpenGit: () => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  onCheckUpdates: () => void;
  availableUpdateTag?: string | null;
  onCloseProject: () => void;
  conflictCount: number;
  totalCount: number;
  is3DPreviewOpen: boolean;
  is3DPreviewPoppedOut: boolean;
  onToggle3DPreview: () => void;
  onTogglePopOut: () => void;
}

const btn =
  'flex items-center gap-1.5 px-2.5 py-1 bg-[#2b2b30] hover:bg-[#38383f] text-[#e4e4e7] border border-[#3f3f46] rounded text-[12px] font-medium transition-colors';

export const MenuBar: React.FC<MenuBarProps> = (p) => {
  const [activeMenu, setActiveMenu] = useState<string | null>(null);

  const menus: { id: string; label: string; items: MenuItem[] }[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'New Project', onClick: p.onNewProject },
        { label: 'Open Project...', shortcut: 'Ctrl+Shift+O', onClick: p.onOpenProject },
        { label: 'Clone Git Project...', onClick: p.onCloneProject },
        { label: 'Convert grzyClothTool Project...', onClick: p.onConvertGrzyProject },
        { label: 'Save Project', shortcut: 'Ctrl+S', onClick: p.onSaveProject },
        { label: 'Save Project As...', shortcut: 'Ctrl+Shift+S', onClick: p.onSaveProjectAs },
        'separator',
        { label: 'Import Folder...', shortcut: 'Ctrl+O', onClick: p.onOpenFolder, disabled: !p.hasProject },
        { label: 'Import FiveM Resource...', onClick: p.onImportResource, disabled: !p.hasProject },
        { label: 'Add Male Drawables...', onClick: () => p.onAddDrawables('male'), disabled: !p.hasProject },
        { label: 'Add Female Drawables...', onClick: () => p.onAddDrawables('female'), disabled: !p.hasProject },
        'separator',
        { label: 'Export FiveM Resource...', onClick: p.onExportFiveM },
        { label: 'Export Singleplayer DLC...', onClick: p.onExportDLC },
        'separator',
        { label: 'Close Project', onClick: p.onCloseProject, danger: true },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl+Z', onClick: p.onUndo, disabled: !p.canUndo },
        { label: 'Redo', shortcut: 'Ctrl+Y', onClick: p.onRedo, disabled: !p.canRedo },
      ],
    },
    {
      id: 'tools',
      label: 'Tools',
      items: [
        { label: 'Fix All Automatic Findings', onClick: p.onFixAll },
        { label: 'Sequential Re-Index Slots', onClick: p.onAutoReindex },
        { label: 'Validate Pack', onClick: p.onValidate },
        'separator',
        { label: 'JOAAT Hash Calculator', onClick: p.onOpenJoaat },
        { label: 'GTA V Setup & Base Ped Extraction', onClick: p.onOpenGameSetup },
        { label: 'Project Git Version Control...', onClick: p.onOpenGit, disabled: !p.hasProject },
        'separator',
        { label: 'Settings...', onClick: p.onOpenSettings },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        { label: 'Clothing', onClick: () => p.onWorkspaceChange('clothing') },
        { label: 'Tattoos', onClick: () => p.onWorkspaceChange('tattoos') },
        'separator',
        { label: p.is3DPreviewOpen ? 'Hide 3D Ped Viewport' : 'Show 3D Ped Viewport', shortcut: 'Ctrl+3', onClick: p.onToggle3DPreview },
        {
          label: p.is3DPreviewPoppedOut ? 'Dock 3D Viewport' : 'Pop-Out 3D Viewport',
          shortcut: 'F11',
          onClick: p.onTogglePopOut,
          hidden: !p.is3DPreviewOpen,
        },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        { label: 'Check for Updates...', onClick: p.onCheckUpdates },
        'separator',
        { label: 'About WardrobeV', onClick: p.onOpenAbout },
      ],
    },
  ];

  return (
    <div className="bg-[#202023] border-b border-[#333338] select-none text-[12px]">
      <div className="flex items-center justify-between px-2 py-0.5 border-b border-[#2d2d32] text-[#a1a1aa]">
        <div className="flex items-center">
          <span className="font-semibold text-white px-2 py-1 mr-2 text-[12px] tracking-tight">WardrobeV</span>
          {menus.map((menu) => (
            <div key={menu.id} className="relative inline-block">
              <button
                onClick={() => setActiveMenu(activeMenu === menu.id ? null : menu.id)}
                className="px-2 py-0.5 hover:bg-[#2e2e33] hover:text-white rounded text-[#d4d4d8] transition-colors"
              >
                {menu.label}
              </button>
              {activeMenu === menu.id && (
                <div
                  className="absolute left-0 top-full mt-0.5 w-60 bg-[#252528] border border-[#3f3f46] rounded shadow-xl py-1 z-50 text-white"
                  onMouseLeave={() => setActiveMenu(null)}
                >
                  {menu.items.map((entry, i) =>
                    entry === 'separator' ? (
                      <div key={`sep-${i}`} className="border-t border-[#3a3a40] my-1" />
                    ) : entry.hidden ? null : (
                      <button
                        key={entry.label}
                        disabled={entry.disabled}
                        onClick={() => {
                          if (entry.disabled) return;
                          setActiveMenu(null);
                          entry.onClick();
                        }}
                        className={`w-full text-left px-3 py-1.5 text-[12px] flex justify-between disabled:opacity-40 disabled:cursor-not-allowed ${
                          entry.danger ? 'hover:bg-red-600 text-red-300 hover:text-white' : 'hover:bg-[#3b82f6]'
                        }`}
                      >
                        <span>{entry.label}</span>
                        {entry.shortcut && <span className="text-[#a1a1aa] text-[10px] font-mono">{entry.shortcut}</span>}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-[#a1a1aa] pr-2">
          {p.availableUpdateTag && (
            <button
              onClick={p.onCheckUpdates}
              className="px-2 py-0.5 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 font-medium text-[10px] transition-colors"
              title="A newer WardrobeV release is available"
            >
              Update {p.availableUpdateTag}
            </button>
          )}
          <span className="font-mono text-[#d4d4d8]" title="Project">
            {p.projectTitle}
            {p.isDirty ? ' •' : ''}
          </span>
          <span>{p.totalCount} drawables</span>
          {p.conflictCount > 0 ? (
            <span className="text-red-400 font-medium">● {p.conflictCount} conflicts</span>
          ) : (
            <span className="text-emerald-400">● 0 conflicts</span>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between px-3 py-1.5 bg-[#1b1b1e] gap-3">
        <div className="flex items-center gap-1.5">
          <div className="flex items-center bg-[#252528] rounded border border-[#38383e] p-0.5 mr-1">
            {[
              { w: 'clothing' as const, label: 'Clothing', icon: Shirt },
              { w: 'tattoos' as const, label: `Tattoos (${p.tattooCount})`, icon: Feather },
            ].map(({ w, label, icon: Icon }) => (
              <button
                key={w}
                onClick={() => p.onWorkspaceChange(w)}
                className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] ${
                  p.workspace === w ? 'bg-[#3b82f6] text-white' : 'text-[#a1a1aa] hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          {p.workspace === 'clothing' && (
            <>
              <button
                onClick={p.onOpenFolder}
                disabled={!p.hasProject}
                title={p.hasProject ? 'Import clothing folder' : 'Create or open a project first'}
                className={`${btn} disabled:opacity-40 disabled:cursor-not-allowed`}
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#a1a1aa]" />
                <span>Import Folder</span>
              </button>
              <button onClick={p.onAutoReindex} className={btn} title="Re-number each component sequentially">
                <ArrowUpDown className="w-3.5 h-3.5 text-[#3b82f6]" />
                <span>Re-Index</span>
              </button>
              <button onClick={p.onFixAll} className={btn} title="Apply every fix that needs no decision">
                <Wand2 className="w-3.5 h-3.5 text-[#a78bfa]" />
                <span>Fix All</span>
              </button>
              <button onClick={p.onValidate} className={btn}>
                <CheckCircle className="w-3.5 h-3.5 text-[#10b981]" />
                <span>Validate</span>
              </button>
            </>
          )}

          <div className="h-4 w-[1px] bg-[#333338] mx-1" />

          <button onClick={p.onExport} className="flex items-center gap-1.5 px-3 py-1 bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded text-[12px] font-medium">
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>

          <button
            onClick={p.onOpenGit}
            disabled={!p.hasProject}
            title={p.hasProject ? 'Project Git Version Control' : 'Create or open a project first'}
            className={`${btn} disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            <FolderGit2 className="w-3.5 h-3.5 text-[#a1a1aa]" />
            <span>Git</span>
          </button>

          {p.workspace === 'clothing' && (
            <>
              <div className="h-4 w-[1px] bg-[#333338] mx-1" />
              <button
                onClick={p.onToggle3DPreview}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[12px] font-medium border ${
                  p.is3DPreviewOpen ? 'bg-[#1e293b] text-[#38bdf8] border-[#0284c7]' : 'bg-[#2b2b30] hover:bg-[#38383f] text-[#e4e4e7] border-[#3f3f46]'
                }`}
                title="Toggle 3D Ped Viewport (Ctrl+3)"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>3D</span>
              </button>
              {p.is3DPreviewOpen && (
                <button
                  onClick={p.onTogglePopOut}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-[12px] border ${
                    p.is3DPreviewPoppedOut ? 'bg-[#3b82f6] text-white border-[#2563eb]' : 'text-[#a1a1aa] hover:text-white hover:bg-[#2b2b30] border-transparent'
                  }`}
                  title={p.is3DPreviewPoppedOut ? 'Dock 3D Viewport' : 'Pop out into its own window (F11)'}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
        </div>

      </div>
    </div>
  );
};
