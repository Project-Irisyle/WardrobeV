import React, { useEffect, useState } from 'react';

interface SlotIndexInputProps {
  value: number;
  onCommit: (newIndex: number) => void;
  className?: string;
}

/** Number field that only commits on Enter or blur, so typing "12" doesn't apply "1" first. */
export const SlotIndexInput: React.FC<SlotIndexInputProps> = ({ value, onCommit, className }) => {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const n = parseInt(draft, 10);
    if (!isNaN(n) && n >= 0 && n <= 999 && n !== value) {
      onCommit(n);
    } else {
      setDraft(String(value));
    }
  };

  return (
    <input
      type="number"
      min={0}
      max={999}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(String(value));
          (e.target as HTMLInputElement).blur();
        }
      }}
      onClick={(e) => e.stopPropagation()}
      className={className}
    />
  );
};
