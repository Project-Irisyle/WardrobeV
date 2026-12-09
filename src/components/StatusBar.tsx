import React from 'react';
import { Hammer, Loader2 } from 'lucide-react';
import { LogEntry } from './ConsoleLog';

interface StatusBarProps {
  lastLog: LogEntry | undefined;
  busy: string | null;
  drawableCount: number;
  textureCount: number;
  tattooCount: number;
  conflictCount: number;
  onBuild: () => void;
}

const levelColour: Record<LogEntry['level'], string> = {
  info: 'text-[#a1a1aa]',
  success: 'text-emerald-400',
  warn: 'text-amber-400',
  error: 'text-red-400',
};

/** Durty-style status strip: last message, an activity bar, and the Build button. */
export const StatusBar: React.FC<StatusBarProps> = ({ lastLog, busy, drawableCount, textureCount, tattooCount, conflictCount, onBuild }) => (
  <div className="relative bg-[#1b1b1e] border-t border-[#333338] select-none">
    {busy && (
      <div className="absolute top-0 inset-x-0 h-[2px] overflow-hidden bg-[#1e293b]">
        <div className="h-full w-1/3 bg-[#3b82f6] animate-[ocs-progress_1.2s_ease-in-out_infinite]" />
      </div>
    )}
    <div className="flex items-center gap-3 px-3 py-1 text-[11px] min-w-0">
      {busy ? (
        <span className="flex items-center gap-1.5 text-[#60a5fa] truncate min-w-0 flex-1">
          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          <span className="truncate">{busy}</span>
        </span>
      ) : (
        <span
          className={`truncate min-w-0 flex-1 ${lastLog ? levelColour[lastLog.level] : 'text-[#71717a]'}`}
          title={lastLog?.message}
        >
          {lastLog?.message ?? 'Ready.'}
        </span>
      )}
      <span className="ml-auto shrink-0 font-mono text-[10px] text-[#71717a]">
        {drawableCount} drawables · {textureCount} textures · {tattooCount} tattoos
        {conflictCount > 0 && <span className="text-red-400"> · {conflictCount} conflicts</span>}
      </span>
      <button
        onClick={onBuild}
        disabled={busy !== null}
        className="shrink-0 flex items-center gap-1.5 px-3 py-0.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium disabled:opacity-50"
      >
        <Hammer className="w-3.5 h-3.5" />
        Build project
      </button>
    </div>
  </div>
);
