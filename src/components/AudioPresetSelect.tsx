import React, { useEffect, useState } from 'react';
import { AUDIO_OPTIONS } from '../types/cloth';

const inputCls =
  'w-full bg-[#18181b] border border-[#3f3f46] rounded px-2 py-1 text-white text-[11px] focus:outline-none focus:border-[#3b82f6]';

const CUSTOM = '__custom__';
const MIXED = '__mixed__';

const GROUPS: { label: string; match: (a: string) => boolean }[] = [
  { label: 'Upper body', match: (a) => a.startsWith('cloth_upper_') },
  { label: 'Lower body', match: (a) => a.startsWith('cloth_lower_') },
  { label: 'Shoes & footsteps', match: (a) => a.startsWith('shoe_') || a.startsWith('footsteps_') },
  {
    label: 'Gear & other',
    match: (a) => a !== 'none' && !/^(cloth_upper_|cloth_lower_|shoe_|footsteps_)/.test(a),
  },
];

/**
 * Dropdown of the known audio presets, with a "Custom..." entry for any other
 * name. `value` null means the selection has mixed values (bulk edit).
 */
export const AudioPresetSelect: React.FC<{ value: string | null; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const known = value !== null && AUDIO_OPTIONS.includes(value);
  const [custom, setCustom] = useState(value !== null && !known);
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => {
    setDraft(value ?? '');
    if (value !== null && !AUDIO_OPTIONS.includes(value)) setCustom(true);
  }, [value]);

  const selected = value === null && !custom ? MIXED : custom ? CUSTOM : (value as string);

  const commitDraft = () => {
    const v = draft.trim();
    if (v && v !== value) onChange(v);
  };

  return (
    <div className="space-y-1.5">
      <select
        value={selected}
        onChange={(e) => {
          const v = e.target.value;
          if (v === CUSTOM) {
            if (known) setDraft('');
            setCustom(true);
            return;
          }
          setCustom(false);
          if (v !== MIXED) onChange(v);
        }}
        className={`${inputCls} font-mono`}
      >
        {value === null && <option value={MIXED}>Mixed</option>}
        <option value="none">none</option>
        {GROUPS.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {AUDIO_OPTIONS.filter(g.match).map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </optgroup>
        ))}
        <option value={CUSTOM}>Custom...</option>
      </select>
      {custom && (
        <input
          value={draft}
          autoFocus={!value || known}
          placeholder="Preset name"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className={`${inputCls} font-mono`}
        />
      )}
    </div>
  );
};
