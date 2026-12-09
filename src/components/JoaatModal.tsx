import React, { useState } from 'react';
import { X, Hash, Copy, Check } from 'lucide-react';

interface JoaatModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** RAGE JOAAT over the UTF-8 bytes, ASCII lower-cased (matches src-tauri/src/cloth/joaat.rs). */
function calculateJoaat(input: string): { unsigned: number; signed: number; hex: string } {
  let hash = 0;
  for (const byte of new TextEncoder().encode(input)) {
    let code = byte;
    if (code >= 65 && code <= 90) {
      code += 32;
    }
    hash = (hash + code) >>> 0;
    hash = (hash + ((hash << 10) >>> 0)) >>> 0;
    hash = (hash ^ (hash >>> 6)) >>> 0;
  }
  hash = (hash + ((hash << 3) >>> 0)) >>> 0;
  hash = (hash ^ (hash >>> 11)) >>> 0;
  hash = (hash + ((hash << 15) >>> 0)) >>> 0;

  const hex = '0x' + (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const signed = hash | 0;

  return { unsigned: hash, signed, hex };
}

export const JoaatModal: React.FC<JoaatModalProps> = ({ isOpen, onClose }) => {
  const [inputString, setInputString] = useState('mp_m_freemode_01');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!isOpen) return null;

  const { unsigned, hex } = calculateJoaat(inputString.trim());

  const copy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const presets = [
    'mp_m_freemode_01',
    'mp_f_freemode_01',
    'jbib_000_u',
    'lowr_000_u',
    'feet_000_u',
    'berd_000_u',
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-sm overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 py-2.5 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e]">
          <div className="flex items-center gap-2">
            <Hash className="w-3.5 h-3.5 text-[#3b82f6]" />
            <h3 className="font-semibold text-white text-[13px]">JOAAT Hash Calculator</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <label className="text-[11px] text-[#a1a1aa] block mb-1">Asset String</label>
            <input
              type="text"
              value={inputString}
              onChange={(e) => setInputString(e.target.value)}
              className="w-full bg-[#18181b] border border-[#333338] rounded px-2.5 py-1.5 text-white font-mono text-[11px] focus:outline-none focus:border-[#3b82f6]"
            />
          </div>

          {/* Presets */}
          <div className="flex flex-wrap gap-1">
            {presets.map((p) => (
              <button
                key={p}
                onClick={() => setInputString(p)}
                className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#28282e] hover:bg-[#32323a] text-[#a1a1aa] border border-[#38383e]"
              >
                {p}
              </button>
            ))}
          </div>

          {/* Results Table */}
          <div className="border-t border-[#2d2d32] pt-2 space-y-1.5 font-mono text-[11px]">
            <div className="flex items-center justify-between bg-[#18181b] border border-[#2d2d32] rounded p-2">
              <div>
                <span className="text-[10px] text-[#71717a] block font-sans">Hexadecimal</span>
                <span className="text-[#3b82f6] font-semibold">{hex}</span>
              </div>
              <button
                onClick={() => copy(hex, 'hex')}
                className="p-1 text-[#71717a] hover:text-white"
              >
                {copiedKey === 'hex' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="flex items-center justify-between bg-[#18181b] border border-[#2d2d32] rounded p-2">
              <div>
                <span className="text-[10px] text-[#71717a] block font-sans">Unsigned 32-bit</span>
                <span className="text-white font-semibold">{unsigned.toString()}</span>
              </div>
              <button
                onClick={() => copy(unsigned.toString(), 'unsigned')}
                className="p-1 text-[#71717a] hover:text-white"
              >
                {copiedKey === 'unsigned' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
