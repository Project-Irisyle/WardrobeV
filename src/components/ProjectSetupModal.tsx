import React, { useEffect, useState } from 'react';
import { FolderOpen, FolderPlus, Clock, X, Settings, FolderGit2 } from 'lucide-react';
import { ExportFormat, RecentProject } from '../types/cloth';
import { sanitizePackName } from './ExportModal';

export interface CreateProjectInput {
  root_dir: string;
  name: string;
  author: string;
  description: string;
  pack_name: string;
  format: ExportFormat;
  export_versioning: boolean;
}

interface ProjectSetupModalProps {
  isOpen: boolean;
  canDismiss: boolean;
  defaultFormat: ExportFormat;
  recentProjects: RecentProject[];
  onClose: () => void;
  onCreate: (input: CreateProjectInput) => Promise<void>;
  onOpenProject: () => Promise<void>;
  onCloneProject: () => Promise<void>;
  onConvertGrzyProject: () => Promise<void>;
  onOpenRecent: (path: string) => Promise<void>;
  onBrowseFolder: () => Promise<string | null>;
  onOpenSettings: () => void;
}

const inputCls =
  'w-full bg-[#18181b] border border-[#333338] rounded px-2.5 py-1.5 text-white text-[11px] focus:outline-none focus:border-[#3b82f6]';

export const ProjectSetupModal: React.FC<ProjectSetupModalProps> = ({
  isOpen,
  canDismiss,
  defaultFormat,
  recentProjects,
  onClose,
  onCreate,
  onOpenProject,
  onCloneProject,
  onConvertGrzyProject,
  onOpenRecent,
  onBrowseFolder,
  onOpenSettings,
}) => {
  const [name, setName] = useState('');
  const [packName, setPackName] = useState('');
  const [packTouched, setPackTouched] = useState(false);
  const [author, setAuthor] = useState('');
  const [description, setDescription] = useState('');
  const [rootDir, setRootDir] = useState('');
  const [format, setFormat] = useState<ExportFormat>(defaultFormat);
  const [versioning, setVersioning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setFormat(defaultFormat);
    setError(null);
  }, [isOpen, defaultFormat]);

  if (!isOpen) return null;

  const cleanPack = sanitizePackName(packTouched ? packName : name);
  const canCreate = !busy && name.trim().length > 0 && cleanPack.length > 0 && rootDir.trim().length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate({
        root_dir: rootDir.trim(),
        name: name.trim(),
        author: author.trim(),
        description: description.trim(),
        pack_name: cleanPack,
        format,
        export_versioning: versioning,
      });
      setName('');
      setPackName('');
      setPackTouched(false);
      setDescription('');
      setRootDir('');
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-2xl overflow-hidden shadow-2xl">
        <div className="px-4 py-3 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e]">
          <div>
            <h3 className="font-semibold text-white text-[13px] leading-tight">WardrobeV Project</h3>
            <p className="text-[10px] text-[#a1a1aa]">Create or open a project before importing clothing assets.</p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex items-center gap-1 px-2 py-1 rounded bg-[#2b2b30] hover:bg-[#38383f] text-[#d4d4d8] border border-[#3f3f46] text-[11px]"
              title="Open WardrobeV Settings"
            >
              <Settings className="w-3.5 h-3.5" />
              Settings
            </button>
            {canDismiss && (
              <button onClick={onClose} className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31]">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_240px]">
          <form onSubmit={handleSubmit} className="p-4 space-y-3 border-r border-[#2d2d32] min-w-0 overflow-hidden">
            <div className="text-[11px] font-semibold text-[#a1a1aa] uppercase tracking-wider">New Project</div>
            {error && <div className="text-[11px] text-red-300 bg-[#2a1a1c] border border-red-900/60 rounded p-2">{error}</div>}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-[#a1a1aa] block mb-1">Project Name *</label>
                <input
                  autoFocus
                  type="text"
                  value={name}
                  placeholder="e.g. LSPD Uniform Pack"
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!packTouched) setPackName(sanitizePackName(e.target.value));
                  }}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="text-[11px] text-[#a1a1aa] block mb-1">Pack / Resource Name *</label>
                <input
                  type="text"
                  value={packTouched ? packName : cleanPack}
                  placeholder="lspd_uniform_pack"
                  onChange={(e) => {
                    setPackTouched(true);
                    setPackName(e.target.value);
                  }}
                  className={`${inputCls} font-mono`}
                />
              </div>
            </div>

            <div>
              <label className="text-[11px] text-[#a1a1aa] block mb-1">Project Root Folder *</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={rootDir}
                  placeholder="Choose a folder for Cache/, Exports/, and .wvproj..."
                  onChange={(e) => setRootDir(e.target.value)}
                  className={`${inputCls} flex-1 font-mono`}
                />
                <button
                  type="button"
                  onClick={async () => {
                    const p = await onBrowseFolder();
                    if (p) setRootDir(p);
                  }}
                  className="px-2.5 py-1.5 bg-[#2b2b30] hover:bg-[#38383f] text-[#d4d4d8] border border-[#3f3f46] rounded text-[11px] shrink-0"
                >
                  Browse...
                </button>
              </div>
              <div
                className="text-[10px] text-[#71717a] mt-1 font-mono truncate max-w-full"
                title={rootDir && cleanPack ? `${rootDir}\\${cleanPack}.wvproj` : undefined}
              >
                {rootDir && cleanPack ? `${rootDir}\\${cleanPack}.wvproj` : 'Creates Cache/, Exports/, and <pack>.wvproj'}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-[#a1a1aa] block mb-1">Author</label>
                <input
                  type="text"
                  value={author}
                  placeholder="Optional"
                  onChange={(e) => setAuthor(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="text-[11px] text-[#a1a1aa] block mb-1">Default Export Target</label>
                <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} className={inputCls}>
                  <option value="five_m_resource">FiveM Resource</option>
                  <option value="alt_v">alt:V Resource</option>
                  <option value="singleplayer_dlc">Singleplayer DLC</option>
                  <option value="raw_organized">Folders Only</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-[11px] text-[#a1a1aa] block mb-1">Description</label>
              <input
                type="text"
                value={description}
                placeholder="Optional notes about this clothing pack"
                onChange={(e) => setDescription(e.target.value)}
                className={inputCls}
              />
            </div>

            <label className="flex items-start gap-2 text-[11px] text-[#d4d4d8] cursor-pointer">
              <input type="checkbox" checked={versioning} onChange={(e) => setVersioning(e.target.checked)} className="mt-0.5" />
              <span>
                Enable export versioning
                <span className="block text-[10px] text-[#71717a]">
                  Exports each build into v1/, v2/, ... subfolders inside Exports/.
                </span>
              </span>
            </label>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={!canCreate}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white font-medium text-[11px]"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                {busy ? 'Creating...' : 'Create Project'}
              </button>
            </div>
          </form>

          <div className="p-4 flex flex-col bg-[#1b1b1e] min-w-0 overflow-hidden">
            <div className="text-[11px] font-semibold text-[#a1a1aa] uppercase tracking-wider mb-2">Open Existing</div>
            <button
              type="button"
              onClick={onOpenProject}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#2b2b30] hover:bg-[#38383f] text-white border border-[#3f3f46] text-[11px] font-medium mb-2"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#60a5fa]" />
              Open .wvproj File...
            </button>
            <button
              type="button"
              onClick={onCloneProject}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-[#222226] hover:bg-[#2c2c32] text-[#d4d4d8] border border-[#333338] text-[11px] mb-2"
              title="Clone a shared WardrobeV Git repository from GitHub, GitLab, or any Git remote"
            >
              <FolderGit2 className="w-3.5 h-3.5 text-emerald-400" />
              Clone Git Project...
            </button>
            <button
              type="button"
              onClick={onConvertGrzyProject}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-[#222226] hover:bg-[#2c2c32] text-[#d4d4d8] border border-[#333338] text-[11px] mb-3"
              title="Convert a grzyClothTool autosave.json into a WardrobeV .wvproj workspace"
            >
              Convert grzyClothTool...
            </button>

            <div className="text-[10px] font-semibold text-[#71717a] uppercase tracking-wider mb-1.5 flex items-center gap-1">
              <Clock className="w-3 h-3" /> Recent Projects
            </div>
            <div className="flex-1 overflow-y-auto space-y-1 max-h-56">
              {recentProjects.length === 0 ? (
                <div className="text-[11px] text-[#52525b] italic">No recent projects yet.</div>
              ) : (
                recentProjects.map((r) => (
                  <button
                    key={r.path}
                    type="button"
                    onClick={() => onOpenRecent(r.path)}
                    title={r.path}
                    className="w-full text-left p-2 rounded bg-[#202024] hover:bg-[#27272c] border border-[#2d2d32] transition-colors"
                  >
                    <div className="text-[11px] font-medium text-[#e4e4e7] truncate">{r.name}</div>
                    <div className="text-[9px] font-mono text-[#71717a] truncate">{r.path}</div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
