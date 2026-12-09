import React from 'react';
import { X, ExternalLink, RefreshCw } from 'lucide-react';
import { WardrobeVLogo } from './WardrobeVLogo';

interface AboutModalProps {
  isOpen: boolean;
  version: string;
  onClose: () => void;
  onCheckUpdates: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ isOpen, version, onClose, onCheckUpdates }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[55] bg-black/65 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-sm overflow-hidden shadow-2xl">
        <div className="px-4 py-2.5 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e]">
          <h3 className="font-semibold text-white text-[13px]">About WardrobeV</h3>
          <button onClick={onClose} className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col items-center text-center space-y-3">
          <WardrobeVLogo size="lg" />
          <div>
            <div className="text-[16px] font-bold text-white tracking-tight">WardrobeV</div>
            <div className="text-[11px] font-mono text-[#71717a]">v{version} · Project Irisyle</div>
          </div>
          <p className="text-[11px] text-[#a1a1aa] leading-relaxed">
            A desktop studio for building, previewing, and exporting GTA V addon clothing packs for FiveM, alt:V, and Singleplayer.
          </p>
          <div className="w-full bg-[#18181b] border border-[#2d2d32] rounded p-2.5 text-[10px] text-[#a1a1aa] leading-relaxed">
            Licensed under <span className="text-white font-semibold">GPL-3.0</span>. Pull Requests are strongly preferred over standalone rebranded forks.
          </div>
          <button
            onClick={() => {
              onClose();
              onCheckUpdates();
            }}
            className="w-full py-1.5 rounded bg-[#27272a] hover:bg-[#323238] border border-[#3f3f46] text-[#e4e4e7] text-[11px] flex items-center justify-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#60a5fa]" />
            Check for Updates
          </button>
          <div className="flex items-center gap-3 pt-1 text-[11px]">
            <a
              href="https://irisyle.live"
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 text-[#60a5fa] hover:text-white"
            >
              irisyle.live <ExternalLink className="w-3 h-3" />
            </a>
            <span className="text-[#3f3f46]">·</span>
            <a
              href="https://github.com/Project-Irisyle/WardrobeV"
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 text-[#60a5fa] hover:text-white"
            >
              GitHub <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
