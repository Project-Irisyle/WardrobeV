import React, { useEffect, useState } from 'react';
import {
  GitBranch,
  GitCommit as GitCommitIcon,
  History,
  RefreshCw,
  RotateCcw,
  X,
  FolderGit2,
  Cloud,
  ArrowDownToLine,
  ArrowUpFromLine,
  Plus,
  AlertTriangle,
  HardDrive,
  UserCheck,
  Check,
} from 'lucide-react';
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
  branches: string[];
  remote_url: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  has_conflicts: boolean;
  conflicts: string[];
  lfs_available: boolean;
  lfs_enabled: boolean;
  user_name: string | null;
  user_email: string | null;
  changes: GitFileChange[];
  commits: GitCommit[];
}

interface GitModalProps {
  isOpen: boolean;
  projectDir: string | null;
  projectFileName: string | null;
  trackCacheBinaries: boolean;
  /** Unsaved in-memory edits: actions that reload the project offer to save them first. */
  isDirty: boolean;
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
  isDirty,
  onClose,
  onSaveProjectFirst,
  onReloadProject,
  onConfirm,
  onLog,
}) => {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [message, setMessage] = useState('');
  const [remoteDraft, setRemoteDraft] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [showNewBranch, setShowNewBranch] = useState(false);
  const [authorName, setAuthorName] = useState('');
  const [authorEmail, setAuthorEmail] = useState('');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const busy = busyLabel !== null;

  const applyStatus = (st: GitStatus) => {
    setStatus(st);
    setRemoteDraft(st.remote_url ?? '');
    if (st.user_name) setAuthorName(st.user_name);
    if (st.user_email) setAuthorEmail(st.user_email);
  };

  const refresh = async () => {
    if (!projectDir) return;
    setError(null);
    try {
      applyStatus(await tauriInvoke<GitStatus>('git_status', { projectDir }));
    } catch (err) {
      setError(String(err));
    }
  };

  useEffect(() => {
    if (isOpen && projectDir) {
      setNotice(null);
      setShowNewBranch(false);
      refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, projectDir]);

  if (!isOpen) return null;

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusyLabel(label);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyLabel(null);
    }
  };

  const handleInit = () =>
    runAction('Initializing...', async () => {
      if (!projectDir) return;
      const st = await tauriInvoke<GitStatus>('git_init', { projectDir, trackCacheBinaries });
      applyStatus(st);
      setNotice('Repository initialized. Project file, Cache/, and Exports/ are tracked for collaboration.');
      onLog(`Initialized Git repository in ${projectDir}`, 'success');
    });

  const handleSaveRemote = (e: React.FormEvent) => {
    e.preventDefault();
    runAction('Saving remote...', async () => {
      if (!projectDir) return;
      const st = await tauriInvoke<GitStatus>('git_set_remote', { projectDir, url: remoteDraft.trim() });
      applyStatus(st);
      setNotice(remoteDraft.trim() ? `Remote 'origin' set to ${remoteDraft.trim()}` : "Removed 'origin' remote.");
      onLog(
        remoteDraft.trim() ? `Configured Git remote origin: ${remoteDraft.trim()}` : "Removed Git remote 'origin'.",
        'success'
      );
    });
  };

  const handleSaveIdentity = (e: React.FormEvent) => {
    e.preventDefault();
    runAction('Saving identity...', async () => {
      if (!projectDir) return;
      const st = await tauriInvoke<GitStatus>('git_set_identity', {
        projectDir,
        name: authorName.trim(),
        email: authorEmail.trim(),
      });
      applyStatus(st);
      setNotice(`Git author set to ${authorName.trim()} <${authorEmail.trim()}>.`);
      onLog(`Configured repo Git identity (${authorName.trim()}).`, 'success');
    });
  };

  const handleFetch = () =>
    runAction('Fetching...', async () => {
      if (!projectDir) return;
      const st = await tauriInvoke<GitStatus>('git_fetch', { projectDir });
      applyStatus(st);
      setNotice(
        st.behind > 0
          ? `Fetched remote: ${st.behind} incoming commit${st.behind === 1 ? '' : 's'} ready to pull.`
          : 'Fetched remote: branch is up to date.'
      );
      onLog(`Fetched Git remote (${st.ahead} ahead, ${st.behind} behind).`, 'info');
    });

  /** Pull / switch / abort reload the project from disk; never drop unsaved edits silently. */
  const saveBeforeReload = async (action: string) => {
    if (!isDirty) return true;
    const ok = await onConfirm(
      'Unsaved Changes',
      `${action} reloads the project from disk. Save your unsaved changes first?`,
      { confirmLabel: 'Save and continue' }
    );
    if (ok) await onSaveProjectFirst();
    return ok;
  };

  const handlePull = () =>
    runAction('Pulling...', async () => {
      if (!projectDir || !(await saveBeforeReload('Pulling'))) return;
      const st = await tauriInvoke<GitStatus>('git_pull', { projectDir });
      applyStatus(st);
      if (st.has_conflicts) {
        setError(`Merge conflicts detected in ${st.conflicts.length} file(s). Resolve them or abort the merge.`);
        onLog(`Git pull resulted in merge conflicts (${st.conflicts.join(', ')}).`, 'warn');
      } else {
        await onReloadProject();
        setNotice('Pulled latest changes from remote and reloaded project.');
        onLog('Pulled latest changes from Git remote and reloaded project.', 'success');
      }
    });

  const handlePush = () =>
    runAction('Pushing...', async () => {
      if (!projectDir) return;
      const st = await tauriInvoke<GitStatus>('git_push', { projectDir });
      applyStatus(st);
      setNotice(`Pushed branch '${st.branch}' to origin.`);
      onLog(`Pushed branch '${st.branch}' to origin.`, 'success');
    });

  const handleEnableLfs = () =>
    runAction('Enabling LFS...', async () => {
      if (!projectDir) return;
      const st = await tauriInvoke<GitStatus>('git_enable_lfs', { projectDir });
      applyStatus(st);
      setNotice('Git LFS enabled for *.ydd, *.ytd, *.ymt, and *.rpf. Commit .gitattributes to share with teammates.');
      onLog('Enabled Git LFS tracking for GTA V binary assets.', 'success');
    });

  const handleSwitchBranch = (branch: string) =>
    runAction(`Switching to ${branch}...`, async () => {
      if (!projectDir || !branch || branch === status?.branch) return;
      if (!(await saveBeforeReload('Switching branch'))) return;
      const st = await tauriInvoke<GitStatus>('git_checkout_branch', { projectDir, branch, create: false });
      applyStatus(st);
      await onReloadProject();
      setNotice(`Switched to branch '${branch}' and reloaded project.`);
      onLog(`Switched Git branch to '${branch}'.`, 'success');
    });

  const handleCreateBranch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    runAction(`Creating ${newBranchName.trim()}...`, async () => {
      if (!projectDir) return;
      const b = newBranchName.trim();
      const st = await tauriInvoke<GitStatus>('git_checkout_branch', { projectDir, branch: b, create: true });
      applyStatus(st);
      setNewBranchName('');
      setShowNewBranch(false);
      setNotice(`Created and switched to branch '${b}'.`);
      onLog(`Created Git branch '${b}'.`, 'success');
    });
  };

  const handleAbortMerge = () =>
    runAction('Aborting merge...', async () => {
      if (!projectDir || !(await saveBeforeReload('Aborting the merge'))) return;
      const st = await tauriInvoke<GitStatus>('git_abort_merge', { projectDir });
      applyStatus(st);
      await onReloadProject();
      setNotice('Merge aborted and working tree restored.');
      onLog('Aborted Git merge.', 'warn');
    });

  const handleCommit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectDir || !message.trim()) return;
    runAction('Committing...', async () => {
      await onSaveProjectFirst();
      const msg = message.trim();
      const st = await tauriInvoke<GitStatus>('git_commit', { projectDir, message: msg });
      applyStatus(st);
      setMessage('');
      setNotice(`Committed "${msg}".`);
      onLog(`Committed project snapshot: "${msg}"`, 'success');
    });
  };

  const handleRestore = async (commit: GitCommit) => {
    if (!projectDir || !projectFileName) return;
    const ok = await onConfirm(
      'Restore Project Snapshot',
      `Restore ${projectFileName} to commit ${commit.hash} ("${commit.message}")? Uncommitted project edits will be overwritten.`,
      { confirmLabel: 'Restore', danger: true }
    );
    if (!ok) return;
    await runAction('Restoring...', async () => {
      const st = await tauriInvoke<GitStatus>('git_restore_file', {
        projectDir,
        commitHash: commit.hash,
        relFile: projectFileName,
      });
      applyStatus(st);
      await onReloadProject();
      setNotice(`Restored ${projectFileName} from ${commit.hash}.`);
      onLog(`Restored ${projectFileName} from commit ${commit.hash}`, 'success');
    });
  };

  const missingIdentity = Boolean(status?.is_repo && (!status.user_name || !status.user_email));

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[86vh]">
        {/* Header */}
        <div className="px-4 py-2.5 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e] gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <FolderGit2 className="w-4 h-4 text-[#3b82f6] shrink-0" />
            <h3 className="font-semibold text-white text-[13px]">Project Git &amp; Collaboration</h3>
            {status?.is_repo && (
              <>
                <div className="flex items-center gap-1 bg-[#27272a] border border-[#38383f] rounded px-1.5 py-0.5 text-[10px]">
                  <GitBranch className="w-3 h-3 text-emerald-400 shrink-0" />
                  <select
                    disabled={busy}
                    value={status.branch}
                    onChange={(e) => handleSwitchBranch(e.target.value)}
                    className="bg-transparent text-white font-mono focus:outline-none cursor-pointer"
                    title="Switch branch"
                  >
                    {status.branches.map((b) => (
                      <option key={b} value={b} className="bg-[#202023] text-white">
                        {b}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setShowNewBranch((v) => !v)}
                    className="p-0.5 rounded hover:bg-[#383842] text-[#a1a1aa] hover:text-white"
                    title="Create new branch"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>

                {(status.ahead > 0 || status.behind > 0) && (
                  <span className="px-1.5 py-0.5 rounded bg-[#27272a] font-mono text-[10px] text-[#d4d4d8]">
                    {status.ahead > 0 && <span className="text-sky-400 mr-1">↑{status.ahead}</span>}
                    {status.behind > 0 && <span className="text-amber-400">↓{status.behind}</span>}
                  </span>
                )}

                {status.lfs_enabled && (
                  <span
                    className="px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-700/50 text-emerald-300 font-mono text-[9px]"
                    title="Git LFS is active for .ydd, .ytd, .ymt, and .rpf files"
                  >
                    LFS
                  </span>
                )}
              </>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {busyLabel && <span className="text-[10px] text-[#60a5fa] mr-1">{busyLabel}</span>}
            <button
              onClick={refresh}
              disabled={busy}
              className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31] disabled:opacity-40"
              title="Refresh Git status"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={onClose} className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31]">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          {error && (
            <div className="text-[11px] text-red-200 bg-[#2a1a1c] border border-red-900/60 rounded p-2.5 break-words select-text">
              {error}
            </div>
          )}
          {notice && (
            <div className="text-[11px] text-emerald-200 bg-emerald-950/40 border border-emerald-800/50 rounded p-2 flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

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
              <p className="text-[#a1a1aa] max-w-md mx-auto leading-relaxed">
                This project folder is not a Git repository yet. Initializing one tracks your{' '}
                <code className="text-white">.wvproj</code>, <code className="text-white">Cache/</code>, and{' '}
                <code className="text-white">Exports/</code> folders so teammates can collaborate with all assets included.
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
              {/* New branch inline form */}
              {showNewBranch && (
                <form
                  onSubmit={handleCreateBranch}
                  className="bg-[#18181b] border border-[#333338] rounded p-2.5 flex items-center gap-2"
                >
                  <GitBranch className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <input
                    type="text"
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="New branch name (e.g. feature/lspd-winter)"
                    className="flex-1 bg-[#202024] border border-[#38383f] rounded px-2 py-1 text-white font-mono text-[11px] focus:outline-none focus:border-[#3b82f6]"
                  />
                  <button
                    type="submit"
                    disabled={busy || !newBranchName.trim()}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium disabled:opacity-50"
                  >
                    Create &amp; Switch
                  </button>
                </form>
              )}

              {/* Merge conflict banner */}
              {status.has_conflicts && (
                <div className="bg-red-950/45 border border-red-800/70 rounded p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-red-200 font-semibold text-[11px]">
                      <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                      <span>Merge Conflicts ({status.conflicts.length})</span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleAbortMerge}
                      className="px-2.5 py-1 rounded bg-red-700 hover:bg-red-600 text-white text-[10px] font-medium disabled:opacity-50"
                    >
                      Abort Merge
                    </button>
                  </div>
                  <div className="font-mono text-[10px] text-red-200/90 space-y-0.5 max-h-24 overflow-y-auto">
                    {status.conflicts.map((f) => (
                      <div key={f}>{f}</div>
                    ))}
                  </div>
                </div>
              )}

              {/* Missing Git author identity helper */}
              {missingIdentity && (
                <form
                  onSubmit={handleSaveIdentity}
                  className="bg-amber-950/35 border border-amber-800/60 rounded p-2.5 space-y-2"
                >
                  <div className="flex items-center gap-1.5 text-amber-200 text-[11px] font-medium">
                    <UserCheck className="w-3.5 h-3.5 text-amber-400" />
                    <span>Set Git Author Identity (required before committing)</span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                      placeholder="Your Name"
                      className="flex-1 bg-[#18181b] border border-[#333338] rounded px-2 py-1 text-white text-[11px] focus:outline-none focus:border-[#3b82f6]"
                    />
                    <input
                      type="email"
                      value={authorEmail}
                      onChange={(e) => setAuthorEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="flex-1 bg-[#18181b] border border-[#333338] rounded px-2 py-1 text-white text-[11px] focus:outline-none focus:border-[#3b82f6]"
                    />
                    <button
                      type="submit"
                      disabled={busy || !authorName.trim() || !authorEmail.trim()}
                      className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-medium disabled:opacity-50 shrink-0"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

              {/* Remote & Sync Panel */}
              <div className="bg-[#18181b] border border-[#2d2d32] rounded p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#a1a1aa]">
                    <Cloud className="w-3.5 h-3.5 text-[#60a5fa]" />
                    <span>Remote Collaboration (origin)</span>
                  </div>
                  {status.lfs_available && !status.lfs_enabled && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleEnableLfs}
                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#27272a] hover:bg-[#323238] border border-[#3f3f46] text-[#d4d4d8] text-[10px] disabled:opacity-50"
                      title="Track *.ydd, *.ytd, *.ymt, *.rpf with Git LFS to support large clothing packs on GitHub/GitLab"
                    >
                      <HardDrive className="w-3 h-3 text-emerald-400" />
                      Enable Git LFS
                    </button>
                  )}
                </div>

                <form onSubmit={handleSaveRemote} className="flex gap-1.5">
                  <input
                    type="text"
                    value={remoteDraft}
                    onChange={(e) => setRemoteDraft(e.target.value)}
                    placeholder="https://github.com/your-org/your-cloth-pack.git"
                    className="flex-1 min-w-0 bg-[#202024] border border-[#333338] rounded px-2.5 py-1.5 text-white font-mono text-[11px] focus:outline-none focus:border-[#3b82f6]"
                  />
                  <button
                    type="submit"
                    disabled={busy || remoteDraft.trim() === (status.remote_url ?? '')}
                    className="px-3 py-1.5 rounded bg-[#2b2b30] hover:bg-[#38383f] border border-[#3f3f46] text-[#e4e4e7] text-[11px] disabled:opacity-40 shrink-0"
                  >
                    Save Remote
                  </button>
                </form>

                <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                  <span className="text-[10px] text-[#71717a] font-mono truncate">
                    {status.upstream ? `Tracking ${status.upstream}` : status.remote_url ? 'Push to set upstream tracking' : 'Add a remote URL to sync with teammates'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy || !status.remote_url}
                      onClick={handleFetch}
                      className="px-2.5 py-1 rounded bg-[#27272a] hover:bg-[#323238] border border-[#383840] text-[#e4e4e7] text-[11px] flex items-center gap-1 disabled:opacity-40"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Fetch
                    </button>
                    <button
                      type="button"
                      disabled={busy || !status.remote_url}
                      onClick={handlePull}
                      className="px-2.5 py-1 rounded bg-[#27272a] hover:bg-[#323238] border border-[#383840] text-[#e4e4e7] text-[11px] flex items-center gap-1 disabled:opacity-40"
                    >
                      <ArrowDownToLine className="w-3 h-3 text-amber-400" />
                      Pull{status.behind > 0 ? ` (${status.behind})` : ''}
                    </button>
                    <button
                      type="button"
                      disabled={busy || !status.remote_url || status.commits.length === 0}
                      onClick={handlePush}
                      className="px-2.5 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[11px] font-medium flex items-center gap-1 disabled:opacity-40"
                    >
                      <ArrowUpFromLine className="w-3 h-3" />
                      Push{status.ahead > 0 ? ` (${status.ahead})` : ''}
                    </button>
                  </div>
                </div>
              </div>

              {/* Working Tree & Commit */}
              <form onSubmit={handleCommit} className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#a1a1aa]">
                  <span className="font-semibold uppercase tracking-wider text-[10px]">
                    Working Tree ({status.changes.length} change{status.changes.length === 1 ? '' : 's'} — includes Cache/ &amp; Exports/)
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
                    disabled={busy || !message.trim() || status.has_conflicts}
                    className="px-3 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white font-medium text-[11px] flex items-center gap-1.5 shrink-0"
                  >
                    <GitCommitIcon className="w-3.5 h-3.5" />
                    Save &amp; Commit
                  </button>
                </div>
              </form>

              {/* Commit History */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#a1a1aa]">
                  <History className="w-3.5 h-3.5" />
                  Commit History ({status.commits.length})
                </div>
                {status.commits.length === 0 ? (
                  <div className="text-[11px] text-[#71717a] italic">No commits yet.</div>
                ) : (
                  <div className="bg-[#18181b] border border-[#2d2d32] rounded divide-y divide-[#27272a] max-h-48 overflow-y-auto">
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
