import React from 'react';
import { Terminal, ChevronUp, ChevronDown, Trash2 } from 'lucide-react';

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
}

interface ConsoleLogProps {
  logs: LogEntry[];
  onClearLogs: () => void;
  isOpen: boolean;
  onToggle: () => void;
  /** Height of the log body in pixels (the bottom pane is resizable). */
  height: number;
}

export const ConsoleLog: React.FC<ConsoleLogProps> = ({ logs, onClearLogs, isOpen, onToggle, height }) => {
  return (
    <div className="bg-[#18181b] select-none text-[11px] font-mono">
      {/* Strip Bar */}
      <div
        onClick={onToggle}
        className="flex items-center justify-between px-3 py-1 bg-[#1f1f23] cursor-pointer hover:bg-[#25252a] text-[#a1a1aa]"
      >
        <div className="flex items-center gap-2">
          <Terminal className="w-3.5 h-3.5 text-[#3b82f6]" />
          <span className="font-sans font-semibold text-[#d4d4d8]">Output & Validation Log</span>
          <span className="text-[10px] text-[#71717a]">({logs.length} entries)</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onClearLogs();
            }}
            className="p-1 hover:text-white text-[#71717a] transition-colors"
            title="Clear Log"
          >
            <Trash2 className="w-3 h-3" />
          </button>
          {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
        </div>
      </div>

      {/* Log Content */}
      {isOpen && (
        <div className="overflow-y-auto p-2 space-y-1 bg-[#141417] select-text" style={{ height }}>
          {logs.length === 0 ? (
            <div className="text-[#52525b] italic">Ready. No warnings or errors.</div>
          ) : (
            logs.map((log) => {
              const color =
                log.level === 'error'
                  ? 'text-red-400'
                  : log.level === 'warn'
                  ? 'text-amber-400'
                  : log.level === 'success'
                  ? 'text-emerald-400'
                  : 'text-[#a1a1aa]';

              return (
                <div key={log.id} className="flex items-start gap-2 leading-relaxed min-w-0">
                  <span className="text-[#52525b] shrink-0">[{log.timestamp}]</span>
                  <span className={`uppercase font-semibold text-[10px] shrink-0 ${color}`}>
                    [{log.level}]
                  </span>
                  <span className={`${color} min-w-0 break-all`}>{log.message}</span>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
