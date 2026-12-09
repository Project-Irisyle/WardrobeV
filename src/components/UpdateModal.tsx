import React, { useState } from 'react';
import { X, Download, ExternalLink, RefreshCw, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { UpdateCheckResult } from '../types/cloth';

interface UpdateModalProps {
  isOpen: boolean;
  update: UpdateCheckResult | null;
  isChecking: boolean;
  error: string | null;
  onClose: () => void;
  onCheckAgain: () => void;
  onInstall: (assetUrl: string, assetName: string) => Promise<void>;
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${(bytes / 1024).toFixed(0)} KB`;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  isOpen,
  update,
  isChecking,
  error,
  onClose,
  onCheckAgain,
  onInstall,
}) => {
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleInstall = async () => {
    if (!update?.asset_url || !update?.asset_name) return;
    setInstalling(true);
    setInstallError(null);
    try {
      await onInstall(update.asset_url, update.asset_name);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
      setInstalling(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/65 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-md overflow-hidden shadow-2xl">
        <div className="px-4 py-2.5 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e]">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-[#3b82f6]" />
            <h3 className="font-semibold text-white text-[13px]">WardrobeV Updates</h3>
          </div>
          <button
            onClick={onClose}
            disabled={installing}
            className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31] disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {isChecking ? (
            <div className="py-6 flex flex-col items-center justify-center gap-2 text-[#a1a1aa]">
              <Loader2 className="w-6 h-6 animate-spin text-[#3b82f6]" />
              <span>Checking GitHub Releases for the latest version...</span>
            </div>
          ) : error ? (
            <div className="space-y-3">
              <div className="flex items-start gap-2.5 p-3 rounded bg-red-950/40 border border-red-800/60 text-red-200">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-semibold text-[12px]">Update Check Failed</div>
                  <div className="text-[11px] text-red-200/80 break-words mt-0.5">{error}</div>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  onClick={onCheckAgain}
                  className="px-3 py-1.5 rounded bg-[#2b2b30] hover:bg-[#38383f] text-white border border-[#3f3f46] flex items-center gap-1.5 text-[11px]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry
                </button>
                <button onClick={onClose} className="px-3 py-1.5 text-[#a1a1aa] hover:text-white text-[11px]">
                  Close
                </button>
              </div>
            </div>
          ) : update && update.update_available ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between bg-[#18181b] border border-[#2d2d32] rounded p-3">
                <div className="min-w-0">
                  <div className="font-semibold text-white text-[13px] truncate">{update.release_name}</div>
                  <div className="text-[11px] font-mono text-[#a1a1aa] mt-0.5">
                    v{update.current_version} <span className="text-[#71717a]">→</span>{' '}
                    <span className="text-emerald-400 font-semibold">{update.tag_name}</span>
                  </div>
                </div>
                {update.asset_size ? (
                  <span className="text-[10px] font-mono text-[#a1a1aa] bg-[#27272a] px-2 py-0.5 rounded shrink-0">
                    {formatBytes(update.asset_size)}
                  </span>
                ) : null}
              </div>

              {update.release_notes.trim() && (
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#71717a] mb-1">Release Notes</div>
                  <div className="bg-[#18181b] border border-[#2d2d32] rounded p-2.5 max-h-44 overflow-y-auto text-[11px] text-[#d4d4d8] whitespace-pre-wrap select-text leading-relaxed">
                    {update.release_notes.trim()}
                  </div>
                </div>
              )}

              {installError && (
                <div className="p-2.5 rounded bg-red-950/40 border border-red-800/60 text-red-200 text-[11px] break-words">
                  {installError}
                </div>
              )}

              {installing && (
                <div className="flex items-center gap-2 text-[11px] text-[#60a5fa]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Downloading {update.asset_name}... WardrobeV will launch the installer automatically.</span>
                </div>
              )}

              <div className="pt-2 border-t border-[#2d2d32] flex items-center justify-between gap-2">
                <a
                  href={update.release_url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 text-[#60a5fa] hover:text-white text-[11px]"
                >
                  View on GitHub <ExternalLink className="w-3 h-3" />
                </a>
                <div className="flex items-center gap-2">
                  <button
                    onClick={onClose}
                    disabled={installing}
                    className="px-3 py-1.5 text-[#a1a1aa] hover:text-white text-[11px] disabled:opacity-40"
                  >
                    Later
                  </button>
                  {update.asset_url && update.asset_name ? (
                    <button
                      onClick={handleInstall}
                      disabled={installing}
                      className="px-3.5 py-1.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded font-medium flex items-center gap-1.5 text-[11px] disabled:opacity-50"
                    >
                      {installing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                      {installing ? 'Downloading...' : 'Download & Install'}
                    </button>
                  ) : (
                    <a
                      href={update.release_url}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3.5 py-1.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded font-medium flex items-center gap-1.5 text-[11px]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Download Release
                    </a>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="py-4 flex flex-col items-center text-center gap-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-400" />
                <div className="font-semibold text-white text-[13px]">You&apos;re up to date!</div>
                <div className="text-[11px] text-[#a1a1aa]">
                  WardrobeV <span className="font-mono text-white">v{update?.current_version ?? '0.2.0'}</span> is the latest release.
                </div>
              </div>
              <div className="pt-2 border-t border-[#2d2d32] flex justify-end gap-2">
                <button
                  onClick={onCheckAgain}
                  className="px-3 py-1.5 rounded bg-[#2b2b30] hover:bg-[#38383f] text-white border border-[#3f3f46] flex items-center gap-1.5 text-[11px]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Check Again
                </button>
                <button onClick={onClose} className="px-3.5 py-1.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded text-[11px]">
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
