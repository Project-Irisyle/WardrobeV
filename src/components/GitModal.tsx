import React, { useEffect, useState } from 'react';
import { GitBranch, GitCommit as GitCommitIcon, History, RefreshCw, RotateCcw, X, FolderGit2 } from 'lucide-react';
import { tauriInvoke } from '../lib/tauri';

interface GitFileChange {
  status: string;
  path: string;
}

interface GitCommit {
  hash: string;
  message: string;
  author: string;
  when: string;
}

interface GitStatus {
  git_available: boolean;
  is_repo: boolean;
  branch: string;
  changes: GitFileChange[];
  commits: GitCommit[];
}

interface GitModalProps {
  isOpen: boolean;
  projectDir: string | null;
  projectFileName: string | null;
  trackCacheBinaries: boolean;
  onClose: () => void;
  onSaveProjectFirst: () => Promise<void>;
  onReloadProject: () => Promise<void>;
  onConfirm: (title: string, message: string, opts?: { confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  onLog: (msg: string, level?: 'info' | 'warn' | 'error' | 'success') => void;
}

export const GitModal: React.FC<GitModalProps> = ({
  isOpen,
  projectDir,
  projectFileName,
  trackCacheBinaries,
  onClose,
  onSaveProjectFirst,
  onReloadProject,
  onConfirm,
  onLog,
}) => {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    if (!projectDir) return;
    setError(null);
    try {
      setStatus(await tauriInvoke<GitStatus>('git_status', { projectDir }));
    } catch (err) {
      setError(String(err));
    }
  };

  useEffect(() => {
    if (isOpen && projectDir) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, projectDir]);

  if (!isOpen) return null;

  const handleInit = async () => {
    if (!projectDir) return;
    setBusy(true);
    setError(null);
    try {
      const st = await tauriInvoke<GitStatus>('git_init', { projectDir, trackCacheBinaries });
      setStatus(st);
      onLog(`Initialized Git repository in ${projectDir}`, 'success');
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectDir || !message.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onSaveProjectFirst();
      const st = await tauriInvoke<GitStatus>('git_commit', { projectDir, message: message.trim() });
      setStatus(st);
      setMessage('');
      onLog(`Committed project snapshot: "${message.trim()}"`, 'success');
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (commit: GitCommit) => {
    if (!projectDir || !projectFileName) return;
    const ok = await onConfirm(
      'Restore Project Snapshot',
      `Restore ${projectFileName} to commit ${commit.hash} ("${commit.message}")? Uncommitted project edits will be overwritten.`,
      { confirmLabel: 'Restore', danger: true }
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const st = await tauriInvoke<GitStatus>('git_restore_file', {
        projectDir,
        commitHash: commit.hash,
        relFile: projectFileName,
      });
      setStatus(st);
      await onReloadProject();
      onLog(`Restored ${projectFileName} from commit ${commit.hash}`, 'success');
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-xl overflow-hidden shadow-2xl flex flex-col max-h-[82vh]">
        <div className="px-4 py-2.5 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e]">
          <div className="flex items-center gap-2">
            <FolderGit2 className="w-4 h-4 text-[#3b82f6]" />
            <h3 className="font-semibold text-white text-[13px]">Project Git Version Control</h3>
            {status?.is_repo && (
              <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#27272a] text-[#a1a1aa] font-mono text-[10px]">
                <GitBranch className="w-3 h-3 text-emerald-400" />
                {status.branch}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button onClick={refresh} className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31]" title="Refresh">
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button onClick={onClose} className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31]">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          {error && <div className="text-[11px] text-red-300 bg-[#2a1a1c] border border-red-900/60 rounded p-2">{error}</div>}

          {!projectDir ? (
            <div className="text-[#a1a1aa] text-center py-6">Create or open a project first to use Git version control.</div>
          ) : !status ? (
            <div className="text-[#71717a] text-center py-6">Checking Git status...</div>
          ) : !status.git_available ? (
            <div className="text-amber-300 bg-[#2a2415] border border-amber-900/60 rounded p-3 text-[11px]">
              Git was not found on your system PATH. Install Git for Windows and restart WardrobeV to enable project version control.
            </div>
          ) : !status.is_repo ? (
            <div className="text-center py-6 space-y-3">
              <p className="text-[#a1a1aa]">
                This project folder is not a Git repository yet. Initializing one creates a <code className="text-white">.gitignore</code>{' '}
                that ignores <code className="text-white">Exports/</code>
                {!trackCacheBinaries ? <> and <code className="text-white">Cache/</code> binaries</> : null}.
              </p>
              <button
                disabled={busy}
                onClick={handleInit}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium text-[11px] disabled:opacity-50"
              >
                <FolderGit2 className="w-3.5 h-3.5" />
                {busy ? 'Initializing...' : 'Initialize Git Repository'}
              </button>
            </div>
          ) : (
            <>
              <form onSubmit={handleCommit} className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#a1a1aa]">
                  <span className="font-semibold uppercase tracking-wider text-[10px]">
                    Working Tree ({status.changes.length} change{status.changes.length === 1 ? '' : 's'})
                  </span>
                </div>
                {status.changes.length > 0 && (
                  <div className="bg-[#18181b] border border-[#2d2d32] rounded p-2 max-h-28 overflow-y-auto font-mono text-[10px] space-y-0.5">
                    {status.changes.map((c, i) => (
                      <div key={`${c.path}-${i}`} className="flex items-center gap-2">
                        <span className="text-amber-400 w-5 shrink-0">{c.status}</span>
                        <span className="text-[#d4d4d8] truncate">{c.path}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="e.g. feat(tops): add LSPD winter jackets"
                    className="flex-1 bg-[#18181b] border border-[#333338] rounded px-2.5 py-1.5 text-white font-mono text-[11px] focus:outline-none focus:border-[#3b82f6]"
                  />
                  <button
                    type="submit"
                    disabled={busy || !message.trim()}
                    className="px-3 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white font-medium text-[11px] flex items-center gap-1.5 shrink-0"
                  >
                    <GitCommitIcon className="w-3.5 h-3.5" />
                    Save & Commit
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#a1a1aa]">
                  <History className="w-3.5 h-3.5" />
                  Commit History ({status.commits.length})
                </div>
                {status.commits.length === 0 ? (
                  <div className="text-[11px] text-[#71717a] italic">No commits yet.</div>
                ) : (
                  <div className="bg-[#18181b] border border-[#2d2d32] rounded divide-y divide-[#27272a] max-h-56 overflow-y-auto">
                    {status.commits.map((c) => (
                      <div key={c.hash} className="p-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] text-[#e4e4e7] truncate">{c.message}</div>
                          <div className="text-[10px] font-mono text-[#71717a]">
                            <span className="text-[#60a5fa]">{c.hash}</span> · {c.author} · {c.when}
                          </div>
                        </div>
                        {projectFileName && (
                          <button
                            disabled={busy}
                            onClick={() => handleRestore(c)}
                            className="shrink-0 flex items-center gap-1 px-2 py-1 rounded bg-[#27272a] hover:bg-[#323238] text-[#d4d4d8] text-[10px] disabled:opacity-50"
                            title={`Restore ${projectFileName} to this commit`}
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restore
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
