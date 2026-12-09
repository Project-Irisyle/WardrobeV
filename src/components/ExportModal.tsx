import React, { useEffect, useState } from 'react';
import { ExportFormat, ExportRequest, ProjectSettings } from '../types/cloth';
import { X, Download, Server, Package, Layers, Box } from 'lucide-react';

interface ExportModalProps {
  isOpen: boolean;
  initialFormat: ExportFormat;
  onClose: () => void;
  onExport: (request: Omit<ExportRequest, 'items' | 'tattoos'>) => void;
  settings: ProjectSettings;
  tattooCount: number;
  onBrowseFolder: () => Promise<string | null>;
  isExporting: boolean;
  totalItemsCount: number;
  conflictCount: number;
}

/** Mirrors sanitize_pack_name in src-tauri/src/cloth/exporter.rs. */
export function sanitizePackName(raw: string): string {
  let out = '';
  for (const c of raw.trim().toLowerCase()) {
    if (/[a-z0-9]/.test(c)) out += c;
    else if (out && !out.endsWith('_')) out += '_';
  }
  return out.replace(/_+$/, '');
}

const FORMATS: {
  id: ExportFormat;
  label: string;
  detail: string;
  icon: React.ElementType;
  accent: string;
  active: string;
}[] = [
  { id: 'five_m_resource', label: 'FiveM', detail: 'fxmanifest + stream/', icon: Server, accent: 'text-[#3b82f6]', active: 'bg-[#273549] border-[#3b82f6]' },
  { id: 'alt_v', label: 'alt:V', detail: 'resource.toml + stream/', icon: Box, accent: 'text-[#f59e0b]', active: 'bg-[#3a2f1a] border-[#f59e0b]' },
  { id: 'singleplayer_dlc', label: 'Singleplayer', detail: 'dlc.rpf', icon: Package, accent: 'text-[#10b981]', active: 'bg-[#20392f] border-[#10b981]' },
  { id: 'raw_organized', label: 'Folders', detail: 'Renamed files only', icon: Layers, accent: 'text-[#a855f7]', active: 'bg-[#312544] border-[#a855f7]' },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  initialFormat,
  onClose,
  onExport,
  onBrowseFolder,
  isExporting,
  totalItemsCount,
  conflictCount,
  settings,
  tattooCount,
}) => {
  const [packName, setPackName] = useState(settings.pack_name);
  const [targetFolder, setTargetFolder] = useState(settings.target_folder);
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [includeInspector, setIncludeInspector] = useState(settings.include_inspector);
  const [versioning, setVersioning] = useState(Boolean(settings.export_versioning));
  const [exportDestination, setExportDestination] = useState(settings.export_destination || settings.pack_name);

  useEffect(() => {
    if (!isOpen) return;
    setFormat(initialFormat);
    setPackName(settings.pack_name);
    setTargetFolder(settings.target_folder);
    setIncludeInspector(settings.include_inspector);
    setVersioning(Boolean(settings.export_versioning));
    setExportDestination(settings.export_destination || settings.pack_name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const cleanName = sanitizePackName(packName);
  const hasContent = totalItemsCount > 0 || tattooCount > 0;
  const canExport = !isExporting && hasContent && cleanName.length > 0 && targetFolder.trim().length > 0 && conflictCount === 0;
  const tattoosSupported = format === 'five_m_resource' || format === 'alt_v';

  const handleBrowse = async () => {
    const selected = await onBrowseFolder();
    if (selected) setTargetFolder(selected);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canExport) return;
    onExport({
      pack_name: cleanName,
      target_folder: targetFolder.trim(),
      format,
      include_inspector: includeInspector && format === 'five_m_resource',
      versioning,
      export_destination: sanitizePackName(exportDestination) || cleanName,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-md overflow-hidden shadow-2xl">
        <div className="px-4 py-2.5 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e]">
          <h3 className="font-semibold text-white text-[13px]">Export Clothing Pack</h3>
          <button
            onClick={onClose}
            className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5">
          <div>
            <label className="text-[11px] font-medium text-[#a1a1aa] block mb-1.5">Export Target Format</label>
            <div className="grid grid-cols-2 gap-2">
              {FORMATS.map((f) => {
                const Icon = f.icon;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFormat(f.id)}
                    className={`p-2.5 rounded border text-left transition-colors ${
                      format === f.id
                        ? `${f.active} text-white`
                        : 'bg-[#18181b] border-[#333338] text-[#a1a1aa] hover:border-[#4f4f56]'
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 mb-1 ${f.accent}`} />
                    <div className="font-semibold text-[11px] text-white">{f.label}</div>
                    <div className="text-[10px] text-[#71717a]">{f.detail}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="text-[11px] text-[#a1a1aa] block mb-1">Pack / Resource Name</label>
            <input
              type="text"
              value={packName}
              onChange={(e) => setPackName(e.target.value)}
              className="w-full bg-[#18181b] border border-[#333338] rounded px-2.5 py-1.5 text-white font-mono text-[11px] focus:outline-none focus:border-[#3b82f6]"
            />
            <div className="text-[10px] text-[#71717a] mt-1">
              {cleanName ? (
                <>
                  Exported as <span className="font-mono text-[#d4d4d8]">{cleanName}</span>
                </>
              ) : (
                <span className="text-red-400">Use at least one letter or digit</span>
              )}
            </div>
          </div>

          <div>
            <label className="text-[11px] text-[#a1a1aa] block mb-1">Destination Directory</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={targetFolder}
                placeholder="Choose a folder..."
                onChange={(e) => setTargetFolder(e.target.value)}
                className="flex-1 bg-[#18181b] border border-[#333338] rounded px-2.5 py-1.5 text-white font-mono text-[11px] focus:outline-none focus:border-[#3b82f6]"
              />
              <button
                type="button"
                onClick={handleBrowse}
                className="px-2.5 py-1.5 bg-[#2b2b30] hover:bg-[#38383f] text-[#d4d4d8] border border-[#3f3f46] rounded text-[11px] transition-colors shrink-0"
              >
                Browse...
              </button>
            </div>
          </div>

          <p className="text-[10px] text-[#71717a] leading-relaxed">
            Drawables are numbered from 000 per component and gender inside the pack. Items without textures or with
            unrecognised names are skipped.
          </p>

          <label className="flex items-start gap-2 text-[11px] text-[#d4d4d8] cursor-pointer">
            <input type="checkbox" checked={versioning} onChange={(e) => setVersioning(e.target.checked)} className="mt-0.5" />
            <span>
              Versioned export subfolders (v1, v2, ...)
              <span className="block text-[10px] text-[#71717a]">
                {versioning
                  ? 'Each build exports into its own vN/ subfolder (an existing direct export is auto-migrated to v1/).'
                  : 'Exports directly into the destination folder.'}
              </span>
            </span>
          </label>

          {format === 'five_m_resource' && (
            <label className="flex items-start gap-2 text-[11px] text-[#d4d4d8] cursor-pointer">
              <input type="checkbox" checked={includeInspector} onChange={(e) => setIncludeInspector(e.target.checked)} className="mt-0.5" />
              <span>
                Include Clothing Inspector
                <span className="block text-[10px] text-[#71717a]">
                  In-game menu (/clothinspector) listing every cloth and tattoo in this pack. Remove it for production servers.
                </span>
              </span>
            </label>
          )}

          {tattooCount > 0 && !tattoosSupported && (
            <div className="text-[11px] text-amber-300 bg-[#2a2415] border border-amber-900/60 rounded p-2">
              {tattooCount} tattoo(s) will be skipped: tattoos export to FiveM and alt:V only.
            </div>
          )}

          {conflictCount > 0 && (
            <div className="text-[11px] text-red-300 bg-[#2a1a1c] border border-red-900/60 rounded p-2">
              {conflictCount} items share a slot number. Run Tools &gt; Auto Re-index or edit their slot numbers first.
            </div>
          )}

          <div className="pt-3 border-t border-[#2d2d32] flex items-center justify-between">
            <span className="text-[#71717a] text-[11px]">
              <span className="font-semibold text-white">{totalItemsCount}</span> drawables
              {tattooCount > 0 && (
                <>
                  , <span className="font-semibold text-white">{tattooCount}</span> tattoos
                </>
              )}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1 text-[#a1a1aa] hover:text-white rounded transition-colors text-[11px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canExport}
                className="px-3.5 py-1.5 bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 disabled:hover:bg-[#2563eb] text-white rounded font-medium transition-colors flex items-center gap-1.5 text-[11px]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExporting ? 'Exporting...' : 'Export'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
