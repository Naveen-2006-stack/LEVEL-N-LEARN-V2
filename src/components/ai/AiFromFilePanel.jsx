import React, { useId, useRef, useState } from 'react';
import { FileUp, X } from 'lucide-react';
import { Alert, Button, Select, Spinner } from '../common/UIComponents.jsx';
import { extractTextFromFile, summariseLabels, MAX_FILE_BYTES } from './extractText.js';
import '../../styles/pages/ai.css';

export const DIFFICULTY_OPTIONS = [
  ['mixed', 'Mixed'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard'],
];
export const BLOOM_OPTIONS = [
  ['remember', 'Remember (recall facts)'], ['understand', 'Understand (explain ideas)'], ['apply', 'Apply (use in a new case)'],
  ['analyze', 'Analyze (compare, find causes)'], ['evaluate', 'Evaluate (judge, justify)'], ['create', 'Create (design, plan)'],
];

/**
 * File upload + difficulty + Bloom pickers for AI quiz generation.
 * Controlled: value = { sourceText, sourceName, difficulty, bloomLevel }; onChange(next).
 * The file is parsed in the browser; only the trimmed text leaves the device.
 */
export function AiFromFilePanel({ value, onChange, disabled = false }) {
  const inputId = useId();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(null);
  const v = value || {};

  const patch = (p) => onChange?.({ ...v, ...p });

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const res = await extractTextFromFile(file);
      setInfo(res);
      onChange?.({ ...v, sourceText: res.text, sourceName: res.sourceName });
    } catch (err) {
      setInfo(null);
      setError(err?.message || 'Could not read that file.');
      onChange?.({ ...v, sourceText: '', sourceName: '' });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const clear = () => {
    setInfo(null); setError('');
    onChange?.({ ...v, sourceText: '', sourceName: '' });
  };

  const used = info ? summariseLabels(info.usedLabels, info.totalUnits, info.kind) : '';

  return (
    <div className="ai-file" data-testid="ai-from-file">
      <div className="ai-file-drop">
        <input
          ref={fileRef}
          id={inputId}
          type="file"
          accept=".pdf,.pptx,.txt,.md,application/pdf,text/plain"
          onChange={onFile}
          disabled={disabled || busy}
          data-testid="ai-file-input"
          aria-label="Choose a PDF, PowerPoint, text or markdown file"
          tabIndex={-1}
        />
        <Button type="button" variant="secondary" size="sm" icon={busy ? <Spinner label="Reading file" /> : <FileUp />}
          disabled={disabled || busy} onClick={() => fileRef.current?.click()}>
          {v.sourceText ? 'Replace file' : 'Add a PDF or slides'}
        </Button>
        <span className="ai-file-meta">PDF, PPTX, TXT or MD, up to {MAX_FILE_BYTES / 1024 / 1024} MB. Read in your browser, never uploaded.</span>
      </div>
      <div aria-live="polite">
        {error && <Alert variant="error" title="Could not use this file">{error}</Alert>}
        {v.sourceText && !error && (
          <div className="stack stack-sm" data-testid="ai-file-summary">
            <div className="spread">
              <span className="ai-file-name">{v.sourceName || 'Source text'}</span>
              <Button type="button" variant="ghost" size="sm" icon={<X />} onClick={clear} disabled={disabled}>Remove</Button>
            </div>
            <span className="ai-file-meta" data-testid="ai-file-meta">
              {v.sourceText.length.toLocaleString()} characters{used ? `, from ${used}` : ''}
              {info?.trimmed ? `. Trimmed evenly from ${info.originalChars.toLocaleString()} to fit.` : '.'}
            </span>
            <pre className="ai-file-preview" tabIndex={0} aria-label="Preview of extracted text" data-testid="ai-file-preview">{v.sourceText.slice(0, 1500)}{v.sourceText.length > 1500 ? '\n...' : ''}</pre>
          </div>
        )}
      </div>
      <div className="ai-file-row">
        <Select label="Difficulty" value={v.difficulty || 'mixed'} onChange={(e) => patch({ difficulty: e.target.value })} disabled={disabled}>
          {DIFFICULTY_OPTIONS.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
        </Select>
        <Select label="Thinking level" hint="Bloom's taxonomy" value={v.bloomLevel || 'understand'} onChange={(e) => patch({ bloomLevel: e.target.value })} disabled={disabled}>
          {BLOOM_OPTIONS.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
        </Select>
      </div>
    </div>
  );
}

export default AiFromFilePanel;
