import React, { useState, useEffect, useRef } from 'react';
import { X, Key, ShieldCheck, Download, Check, AlertCircle } from 'lucide-react';

export interface GameStatus {
  found: boolean;
  game_path: string | null;
  exe_path: string | null;
  keys_extracted: boolean;
  base_ped_extracted: boolean;
  message: string;
}

interface GameSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  status: GameStatus | null;
  onSelectGameFolder: () => Promise<string | null>;
  onExtractAssets: (customPath?: string) => Promise<string>;
  onRefreshStatus: () => void;
}

export const GameSetupModal: React.FC<GameSetupModalProps> = ({
  isOpen,
  onClose,
  status,
  onSelectGameFolder,
  onExtractAssets,
  onRefreshStatus,
}) => {
  const [customPath, setCustomPath] = useState('');
  const [isExtracting, setIsExtracting] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ text: string; error: boolean } | null>(null);

  // Prefill with the detected / saved folder when the dialog opens, but never replace a
  // folder the user has browsed to or typed (a status refresh would otherwise undo it).
  const userEditedRef = useRef(false);
  useEffect(() => {
    if (!isOpen) return;
    userEditedRef.current = false;
    setCustomPath(status?.game_path ?? '');
    setActionMessage(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);
  useEffect(() => {
    if (isOpen && !userEditedRef.current && status?.game_path) setCustomPath(status.game_path);
  }, [isOpen, status?.game_path]);

  if (!isOpen) return null;

  const handleBrowse = async () => {
    const selected = await onSelectGameFolder();
    if (selected) {
      userEditedRef.current = true;
      setCustomPath(selected);
    }
  };

  const handleExtract = async () => {
    setIsExtracting(true);
    setActionMessage(null);
    try {
      const msg = await onExtractAssets(customPath.trim() || undefined);
      setActionMessage({ text: msg, error: false });
      onRefreshStatus();
    } catch (err) {
      setActionMessage({ text: String(err), error: true });
    } finally {
      setIsExtracting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 text-[12px] select-none font-sans">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-lg overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 py-2.5 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e]">
          <div className="flex items-center gap-2">
            <Key className="w-4 h-4 text-[#3b82f6]" />
            <h3 className="font-semibold text-white text-[13px]">GTA V Game Integration & Decryption</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 space-y-4">
          <p className="text-[12px] text-[#a1a1aa]">
            To decrypt retail RPF archives and render the genuine in-game 3D ped character, WardrobeV
            derives the AES/NG decryption keys from your legal <code className="text-white font-mono">GTA5.exe</code> installation.
          </p>

          {/* Path Selector */}
          <div>
            <label className="text-[11px] text-[#a1a1aa] block mb-1 font-medium">
              GTA V Game Installation Folder
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={customPath}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setCustomPath(e.target.value);
                }}
                placeholder="e.g. E:\Games\SteamLibrary\steamapps\common\Grand Theft Auto V"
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

          {/* Status Indicators */}
          <div className="bg-[#18181b] border border-[#2d2d32] rounded p-3 space-y-2 font-mono text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-[#a1a1aa]">Game Executable:</span>
              {status?.found ? (
                <span className="text-emerald-400 font-semibold flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  GTA5.exe Detected
                </span>
              ) : (
                <span className="text-amber-400 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" />
                  Not Found
                </span>
              )}
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[#a1a1aa]">Decryption Keys:</span>
              {status?.keys_extracted ? (
                <span className="text-emerald-400 font-semibold flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Extracted & Cached
                </span>
              ) : (
                <span className="text-[#71717a]">Pending Extraction</span>
              )}
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[#a1a1aa]">Base Ped Meshes:</span>
              {status?.base_ped_extracted ? (
                <span className="text-emerald-400 font-semibold flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  Extracted (mp_m / mp_f)
                </span>
              ) : (
                <span className="text-[#71717a]">Pending Extraction</span>
              )}
            </div>
          </div>

          {/* Status Feedback Message */}
          {actionMessage && (
            <div
              className={`p-2.5 rounded border text-[11px] ${
                actionMessage.error
                  ? 'bg-red-950/40 border-red-900/60 text-red-300'
                  : 'bg-emerald-950/40 border-emerald-900/60 text-emerald-300'
              }`}
            >
              {actionMessage.text}
            </div>
          )}

          {/* Extraction Action */}
          <div className="pt-2 border-t border-[#2d2d32] flex items-center justify-between">
            <span className="text-[11px] text-[#71717a]">
              Keys and assets are cached locally in AppData.
            </span>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-[#a1a1aa] hover:text-white rounded transition-colors text-[11px]"
              >
                Close
              </button>

              <button
                type="button"
                onClick={handleExtract}
                disabled={isExtracting || !customPath.trim()}
                className="px-3.5 py-1.5 bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white rounded font-medium transition-colors flex items-center gap-1.5 text-[11px]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExtracting ? 'Extracting Keys & Assets...' : 'Extract Keys & Peds'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
