import React, { useEffect, useState } from 'react';
import { Check, PencilLine, Plus, Trash2, X } from 'lucide-react';
import { Alert, Button, TextArea, TextInput } from '../common/UIComponents.jsx';
import { useI18n } from '../../i18n/index.jsx';
import '../../styles/pages/swap.css';

// question-swap: lobby UI for a room whose questions are written by the players.
const LETTERS = ['A', 'B', 'C', 'D'];
const MAX_OPTIONS = 4;
const MIN_OPTIONS = 2;
const blankDraft = () => ({ questionText: '', options: ['', '', '', ''], correctOption: null });
const fromSaved = (q) => (q ? {
  questionText: q.question_text || '',
  options: [...(q.options || []), '', '', '', ''].slice(0, Math.max(MAX_OPTIONS, (q.options || []).length)),
  correctOption: Number.isInteger(q.correct_option) ? q.correct_option : null,
} : blankDraft());

/** Player: write one question with 2-4 answers and mark the correct one. */
export function SwapWriter({ roomPin, playerToken, saved, onSaved }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() => fromSaved(saved));
  const [editing, setEditing] = useState(!saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [optionCount, setOptionCount] = useState(() => Math.max(MIN_OPTIONS + 1, (saved?.options || []).length || 4));

  // Keep in sync when the server copy arrives (e.g. after a refresh).
  useEffect(() => {
    if (saved && !editing) setDraft(fromSaved(saved));
    if (!saved && !busy) setEditing(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  const setOption = (i, v) => setDraft((d) => {
    const options = [...d.options];
    options[i] = v;
    return { ...d, options };
  });

  const removeOption = (i) => {
    if (optionCount <= MIN_OPTIONS) return;
    setDraft((d) => {
      const options = d.options.filter((_, idx) => idx !== i).concat('');
      let correctOption = d.correctOption;
      if (correctOption === i) correctOption = null;
      else if (correctOption !== null && correctOption > i) correctOption -= 1;
      return { ...d, options, correctOption };
    });
    setOptionCount((n) => n - 1);
  };

  const send = async (body) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/game/swap/question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomPin, playerToken, ...body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || t('swap.saveFail'));
      onSaved?.(data.data);
      return data.data;
    } catch (e) {
      setError(e.message === 'Failed to fetch' ? t('swap.saveFail') : e.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    const options = draft.options.slice(0, optionCount);
    if (!draft.questionText.trim()) { setError(t('swap.err.noQuestion')); return; }
    if (options.filter((o) => o.trim()).length < MIN_OPTIONS) { setError(t('swap.err.fewAnswers')); return; }
    if (draft.correctOption === null || draft.correctOption >= optionCount || !options[draft.correctOption]?.trim()) { setError(t('swap.err.noCorrect')); return; }
    const out = await send({ questionText: draft.questionText, options, correctOption: draft.correctOption });
    if (out) setEditing(false);
  };

  const withdraw = async () => {
    const out = await send({ withdraw: true });
    if (out) { setDraft(blankDraft()); setOptionCount(4); setEditing(true); }
  };

  if (saved && !editing) {
    return (
      <section className="swap-card" aria-labelledby="swap-saved-title">
        <div className="swap-saved-head">
          <span className="swap-done" aria-hidden="true"><Check size={18} /></span>
          <h2 id="swap-saved-title">{t('swap.saved.title')}</h2>
        </div>
        <p className="swap-muted">{t('swap.saved.text')}</p>
        <div className="swap-preview">
          <p className="swap-preview-q">{saved.question_text}</p>
          <ul>
            {saved.options.map((o, i) => (
              <li key={i} className={`opt-${i} ${i === saved.correct_option ? 'is-correct' : ''}`}>
                <b aria-hidden="true">{LETTERS[i]}</b><span>{o}</span>
                {i === saved.correct_option && <em>{t('swap.correct')}</em>}
              </li>
            ))}
          </ul>
        </div>
        {error && <Alert variant="error">{error}</Alert>}
        <div className="swap-row">
          <Button variant="secondary" icon={<PencilLine />} onClick={() => setEditing(true)} disabled={busy}>{t('swap.edit')}</Button>
          <Button variant="ghost" icon={<Trash2 />} onClick={withdraw} loading={busy}>{t('swap.withdraw')}</Button>
        </div>
      </section>
    );
  }

  return (
    <form className="swap-card" onSubmit={submit} aria-labelledby="swap-write-title" noValidate>
      <h2 id="swap-write-title">{t('swap.write.title')}</h2>
      <p className="swap-muted">{t('swap.write.text')}</p>
      <TextArea
        id="swap-question"
        label={t('swap.question')}
        rows={2}
        maxLength={300}
        value={draft.questionText}
        onChange={(e) => setDraft((d) => ({ ...d, questionText: e.target.value }))}
        placeholder={t('swap.question.placeholder')}
      />
      <fieldset className="swap-options">
        <legend>{t('swap.answers')}</legend>
        <p className="swap-muted swap-tip">{t('swap.answers.tip')}</p>
        {Array.from({ length: optionCount }, (_, i) => {
          const on = draft.correctOption === i;
          return (
            <div className={`swap-opt opt-${i}${on ? ' is-correct' : ''}`} key={i}>
              <button
                type="button"
                className="swap-mark"
                aria-pressed={on}
                aria-label={t('swap.markCorrect', { letter: LETTERS[i] })}
                onClick={() => setDraft((d) => ({ ...d, correctOption: i }))}
              >
                {on ? <Check size={18} aria-hidden="true" /> : LETTERS[i]}
              </button>
              <TextInput
                id={`swap-opt-${i}`}
                aria-label={t('swap.answerN', { letter: LETTERS[i] })}
                maxLength={120}
                value={draft.options[i] || ''}
                onChange={(e) => setOption(i, e.target.value)}
                placeholder={t('swap.answer.placeholder', { letter: LETTERS[i] })}
              />
              {optionCount > MIN_OPTIONS && (
                <button type="button" className="swap-remove" aria-label={t('swap.removeAnswer', { letter: LETTERS[i] })} onClick={() => removeOption(i)}>
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
        {optionCount < MAX_OPTIONS && (
          <Button variant="ghost" size="sm" icon={<Plus />} onClick={() => setOptionCount((n) => n + 1)}>{t('swap.addAnswer')}</Button>
        )}
      </fieldset>
      {error && <Alert variant="error">{error}</Alert>}
      <div className="swap-row">
        <Button id="swap-submit-btn" type="submit" variant="highlight" loading={busy}>{saved ? t('swap.update') : t('swap.lockIn')}</Button>
        {saved && <Button variant="ghost" onClick={() => { setDraft(fromSaved(saved)); setEditing(false); setError(''); }} disabled={busy}>{t('swap.cancel')}</Button>}
      </div>
    </form>
  );
}

/** Host: how many questions are in, and who has written. Never the questions themselves. */
export function SwapHostProgress({ count, playerCount, min }) {
  const { t } = useI18n();
  const pct = playerCount > 0 ? Math.min(100, Math.round((count / playerCount) * 100)) : 0;
  return (
    <section className="swap-card swap-host" aria-labelledby="swap-host-title">
      <h2 id="swap-host-title">{t('swap.host.title')}</h2>
      <p className="swap-muted">{t('swap.host.text')}</p>
      <div className="swap-count" role="status">
        <b>{count}</b><span>{t('swap.host.of', { total: playerCount })}</span>
      </div>
      <div className="progress progress-hi" aria-hidden="true"><i style={{ '--pct': `${pct}%` }} /></div>
      {count < min && <p className="swap-muted">{t('swap.host.needMin', { min })}</p>}
    </section>
  );
}

/** Player, during play: shown instead of their own question. */
export function SwapSitOut() {
  const { t } = useI18n();
  return (
    <div className="swap-sitout" role="status">
      <span className="swap-seat" aria-hidden="true"><PencilLine size={34} /></span>
      <h2>{t('swap.sitout.title')}</h2>
      <p>{t('swap.sitout.text')}</p>
    </div>
  );
}
