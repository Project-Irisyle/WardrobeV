import React, { useEffect, useState } from 'react';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';

export interface DialogRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** When set, renders a text/number input prompt instead of a plain confirm dialog. */
  prompt?: {
    defaultValue: string;
    placeholder?: string;
    type?: 'text' | 'number';
  };
  resolve: (result: string | boolean | null) => void;
}

export const ConfirmModal: React.FC<{ dialog: DialogRequest | null; onDone: () => void }> = ({ dialog, onDone }) => {
  const [value, setValue] = useState('');

  useEffect(() => {
    if (dialog?.prompt) setValue(dialog.prompt.defaultValue);
  }, [dialog]);

  if (!dialog) return null;

  const close = (result: string | boolean | null) => {
    dialog.resolve(result);
    onDone();
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/65 flex items-center justify-center p-4 text-[12px] select-none">
      <div className="bg-[#202023] border border-[#3f3f46] rounded-lg w-full max-w-sm overflow-hidden shadow-2xl">
        <div className="px-4 py-2.5 border-b border-[#2d2d32] flex items-center justify-between bg-[#1b1b1e]">
          <div className="flex items-center gap-2">
            {dialog.danger ? (
              <AlertTriangle className="w-4 h-4 text-amber-400" />
            ) : (
              <HelpCircle className="w-4 h-4 text-[#3b82f6]" />
            )}
            <h3 className="font-semibold text-white text-[13px]">{dialog.title}</h3>
          </div>
          <button
            onClick={() => close(dialog.prompt ? null : false)}
            className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2c2c31]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            close(dialog.prompt ? value : true);
          }}
          className="p-4 space-y-3"
        >
          <p className="text-[#d4d4d8] leading-relaxed">{dialog.message}</p>
          {dialog.prompt && (
            <input
              autoFocus
              type={dialog.prompt.type ?? 'text'}
              value={value}
              placeholder={dialog.prompt.placeholder}
              onChange={(e) => setValue(e.target.value)}
              className="w-full bg-[#18181b] border border-[#3f3f46] rounded px-2.5 py-1.5 text-white font-mono text-[12px] focus:outline-none focus:border-[#3b82f6]"
            />
          )}
          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => close(dialog.prompt ? null : false)}
              className="px-3 py-1.5 text-[#a1a1aa] hover:text-white rounded text-[11px]"
            >
              {dialog.cancelLabel ?? 'Cancel'}
            </button>
            <button
              type="submit"
              className={`px-3.5 py-1.5 rounded font-medium text-white text-[11px] ${
                dialog.danger ? 'bg-red-600 hover:bg-red-700' : 'bg-[#2563eb] hover:bg-[#1d4ed8]'
              }`}
            >
              {dialog.confirmLabel ?? 'OK'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
