import React, { useId, useState } from 'react';
import { X } from 'lucide-react';
import '../../styles/globals.css';
import '../../styles/pages/bank.css';

const clean = (t) => String(t || '').trim().toLowerCase().slice(0, 40);

/** Chip input: Enter or comma adds a tag, Backspace on empty input removes the last one. */
export function TagInput({ label, value = [], onChange, placeholder = 'Type a tag and press Enter', max = 20, id }) {
  const auto = useId();
  const inputId = id || auto;
  const [draft, setDraft] = useState('');

  const add = (raw) => {
    const parts = String(raw).split(',').map(clean).filter(Boolean);
    if (!parts.length) return;
    const next = Array.from(new Set([...value, ...parts])).slice(0, max);
    onChange(next);
    setDraft('');
  };
  const remove = (t) => onChange(value.filter((x) => x !== t));

  return (
    <div className="field">
      {label && <label htmlFor={inputId}>{label}</label>}
      <div className="tag-input">
        {value.map((t) => (
          <span className="tag-chip" key={t}>
            {t}
            <button type="button" aria-label={`Remove tag ${t}`} onClick={() => remove(t)}><X size={14} aria-hidden="true" /></button>
          </span>
        ))}
        <input
          id={inputId}
          type="text"
          value={draft}
          maxLength={40}
          placeholder={value.length >= max ? '' : placeholder}
          disabled={value.length >= max}
          onChange={(e) => (e.target.value.includes(',') ? add(e.target.value) : setDraft(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); add(draft); }
            else if (e.key === 'Backspace' && !draft && value.length) remove(value[value.length - 1]);
          }}
          onBlur={() => add(draft)}
        />
      </div>
    </div>
  );
}

export default TagInput;
