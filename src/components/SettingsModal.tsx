import React, { useEffect, useState } from 'react';
import { X, Settings as SettingsIcon, Trash2, Check, FolderOpen } from 'lucide-react';
import { AppSettings, ExportFormat, GTA_TEXTURE_FORMATS, SourceUpdateMode } from '../types/cloth';
import { tauriInvoke } from '../lib/tauri';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onSave: (next: AppSettings) => Promise<void>;
  onBrowseGta: () => Promise<string | null>;
  onLog: (msg: string, level?: 'info' | 'warn' | 'error' | 'success') => void;
  /** Files the open project uses, which Clear cache must keep. */
  inUsePaths: () => string[];
}

const inputCls =
  'bg-[#18181b] border border-[#333338] rounded px-2.5 py-1.5 text-white text-[11px] focus:outline-none focus:border-[#3b82f6]';

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSave,
  onBrowseGta,
  onLog,
  inUsePaths,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    if (isOpen) setDraft(settings);
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } catch (err) {
      onLog(`Could not save settings: ${String(err)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    setClearing(true);
    try {
      const freed = await tauriInvoke<number>('clear_app_cache', { keep: inUsePaths() });
      const mb = (freed / (1024 * 1024)).toFixed(2);
      onLog(`Cleared the preview cache and unused generated textures (${mb} MB freed).`, 'success');
    } catch (err) {
      onLog(`Cache cleanup failed: ${String(err)}`, 'error');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[55] bg-black/60 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-md overflow-hidden shadow-2xl">
        <div className="px-4 py-2.5 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e]">
          <div className="flex items-center gap-2">
            <SettingsIcon className="w-4 h-4 text-[#3b82f6]" />
            <h3 className="font-semibold text-white text-[13px]">WardrobeV Settings</h3>
          </div>
          <button onClick={onClose} className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 space-y-3.5">
          <div>
            <label className="text-[11px] text-[#a1a1aa] block mb-1">GTA V Installation Folder</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={draft.gta_path ?? ''}
                onChange={(e) => setDraft({ ...draft, gta_path: e.target.value.trim() || null })}
                placeholder="Auto-detect from Registry / Steam"
                className={`${inputCls} flex-1 font-mono`}
              />
              <button
                type="button"
                onClick={async () => {
                  const p = await onBrowseGta();
                  if (p) setDraft({ ...draft, gta_path: p });
                }}
                className="px-2.5 py-1.5 bg-[#2b2b30] hover:bg-[#38383f] text-[#d4d4d8] border border-[#3f3f46] rounded text-[11px] flex items-center gap-1 shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Browse
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-[#a1a1aa] block mb-1">Default Optimize Max Size</label>
              <select
                value={draft.default_max_dim}
                onChange={(e) => setDraft({ ...draft, default_max_dim: Number(e.target.value) })}
                className={`${inputCls} w-full`}
              >
                <option value={1024}>1024 px</option>
                <option value={2048}>2048 px (Recommended)</option>
                <option value={4096}>4096 px</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] text-[#a1a1aa] block mb-1">Default Export Format</label>
              <select
                value={draft.default_export_format}
                onChange={(e) => setDraft({ ...draft, default_export_format: e.target.value as ExportFormat })}
                className={`${inputCls} w-full`}
              >
                <option value="five_m_resource">FiveM</option>
                <option value="alt_v">alt:V</option>
                <option value="singleplayer_dlc">Singleplayer DLC</option>
                <option value="raw_organized">Folders</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-[11px] text-[#a1a1aa] block mb-1">Default Texture Pixel Format</label>
            <select
              value={draft.default_texture_format || 'bc7'}
              onChange={(e) => setDraft({ ...draft, default_texture_format: e.target.value })}
              className={`${inputCls} w-full`}
            >
              {GTA_TEXTURE_FORMATS.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] text-[#a1a1aa] block mb-1">When a Linked Source File Is Saved</label>
            <select
              value={draft.source_updates ?? 'ask'}
              onChange={(e) => setDraft({ ...draft, source_updates: e.target.value as SourceUpdateMode })}
              className={`${inputCls} w-full`}
            >
              <option value="off">Off: leave the texture until I bake it</option>
              <option value="ask">Ask: offer to update the texture</option>
              <option value="on">On: update the texture straight away</option>
            </select>
            <span className="block text-[10px] text-[#71717a] mt-1">
              Applies to textures imported from an image and to linked PSD / PDN files. Changed sources are always baked before export.
            </span>
          </div>

          <label className="flex items-start gap-2 text-[11px] text-[#d4d4d8] cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={draft.git_track_cache_binaries ?? true}
              onChange={(e) => setDraft({ ...draft, git_track_cache_binaries: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              Track Cache/ and Exports/ files in project Git repos
              <span className="block text-[10px] text-[#71717a]">
                On by default for full remote collaboration (includes all cached assets and exports).
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 text-[11px] text-[#d4d4d8] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.auto_check_updates ?? true}
              onChange={(e) => setDraft({ ...draft, auto_check_updates: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              Automatically check for updates on startup
              <span className="block text-[10px] text-[#71717a]">
                Checks the latest GitHub Release tag on Project-Irisyle/WardrobeV when launching.
              </span>
            </span>
          </label>

          <div className="pt-2 border-t border-[#2d2d32] flex items-center justify-between">
            <button
              type="button"
              disabled={clearing}
              onClick={handleClearCache}
              title="Delete 3D preview and base-ped caches (rebuilt on demand) and optimised textures no open item uses"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#27272a] hover:bg-[#323238] text-[#d4d4d8] text-[11px] disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5 text-amber-400" />
              {clearing ? 'Clearing...' : 'Clear cache'}
            </button>

            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="px-3 py-1.5 text-[#a1a1aa] hover:text-white text-[11px]">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-3.5 py-1.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded font-medium flex items-center gap-1.5 text-[11px] disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                Save
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
