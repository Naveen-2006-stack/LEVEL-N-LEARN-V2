import React from 'react';
import { Plus, Trash2, ArrowUp, ArrowDown, Circle, CircleCheck, Square, SquareCheck, TriangleAlert } from 'lucide-react';
import { Button, Select } from '../common/UIComponents.jsx';
import { QUESTION_TYPES, QUESTION_TYPE_LABELS } from '../../shared/questionTypes.js';
import '../../styles/pages/question-types.css';

/**
 * Per-question-type editor. QuizEditor keeps its own four-option MCQ block and renders
 * this component for the type picker and for every non-mcq type.
 * `q` is the editor question; `onPatch(partial)` merges changes into it.
 */

const MAX_OPTIONS = 8;
const MAX_ACCEPTED = 10;
const OPTION_LIMIT = 500;

/** Fields to apply when the author switches a question to `type`. */
export function typeSwitchPatch(q, type) {
  if (type === q.question_type) return {};
  const nonEmpty = (q.options || []).filter((o) => String(o).trim());
  if (type === 'mcq') {
    const opts = (q.question_type === 'type_answer' || q.question_type === 'true_false' ? [] : (q.options || [])).slice(0, 4);
    while (opts.length < 4) opts.push('');
    return { question_type: 'mcq', options: opts, correct_option: Math.min(q.correct_option || 0, 3), correct_options: null, accepted_answers: null };
  }
  if (type === 'true_false') {
    return { question_type: 'true_false', options: ['True', 'False'], correct_option: q.question_type === 'mcq' && q.correct_option === 1 ? 1 : 0, correct_options: null, accepted_answers: null };
  }
  if (type === 'type_answer') {
    const seed = q.question_type === 'mcq' ? (q.options[q.correct_option] || '').trim() : '';
    return { question_type: 'type_answer', options: [], correct_option: 0, correct_options: null, accepted_answers: [seed || ''] };
  }
  // multi_select / ordering need free-form option lists
  const keep = ['mcq', 'multi_select', 'ordering'].includes(q.question_type) ? (q.options || []).slice(0, MAX_OPTIONS) : [];
  while (keep.length < 4) keep.push('');
  return {
    question_type: type,
    options: keep,
    correct_option: 0,
    correct_options: type === 'multi_select' ? (q.question_type === 'mcq' && nonEmpty.length ? [q.correct_option || 0] : []) : null,
    accepted_answers: null,
  };
}

/** Error text for the type-specific part of a question, or '' when fine. */
export function validateTypeFields(q) {
  const type = q.question_type || 'mcq';
  if (type === 'type_answer') {
    return (q.accepted_answers || []).some((a) => a.trim()) ? '' : 'Add at least one accepted answer.';
  }
  if (type === 'true_false' || type === 'mcq') return '';
  const filled = (q.options || []).filter((o) => o.trim()).length;
  if (filled < 2) return 'Fill in at least two options.';
  if (type === 'multi_select') {
    const ok = (q.correct_options || []).some((i) => (q.options[i] || '').trim());
    if (!ok) return 'Tick at least one correct option.';
  }
  return '';
}

/** API payload fragment for non-mcq types (blank rows dropped, indexes re-pointed). */
export function serializeTypeFields(q) {
  const type = q.question_type || 'mcq';
  if (type === 'mcq') return {};
  if (type === 'true_false') return { question_type: type, options: ['True', 'False'], correct_option: q.correct_option === 1 ? 1 : 0 };
  if (type === 'type_answer') {
    return { question_type: type, options: [], correct_option: 0, accepted_answers: (q.accepted_answers || []).map((a) => a.trim()).filter(Boolean) };
  }
  const kept = (q.options || []).map((text, idx) => ({ text: text.trim(), idx })).filter((o) => o.text);
  const out = { question_type: type, options: kept.map((o) => o.text), correct_option: 0 };
  if (type === 'multi_select') {
    out.correct_options = kept.map((o, i) => ((q.correct_options || []).includes(o.idx) ? i : -1)).filter((i) => i >= 0);
    out.correct_option = out.correct_options[0] ?? 0;
  }
  return out;
}

function ListError({ children }) {
  if (!children) return null;
  return (
    <p className="field-error" role="alert">
      <TriangleAlert size={16} aria-hidden="true" style={{ flex: 'none', marginTop: 2 }} />
      {children}
    </p>
  );
}

export default function QuestionTypeFields({ q, qi, onPatch, error }) {
  const type = q.question_type || 'mcq';
  const setOptions = (options, extra = {}) => onPatch({ options, ...extra });
  const setOption = (i, v) => setOptions(q.options.map((o, k) => (k === i ? v : o)));
  const addOption = () => q.options.length < MAX_OPTIONS && setOptions([...q.options, '']);

  const removeOption = (i) => {
    if (q.options.length <= 2) return;
    const extra = {};
    if (type === 'multi_select') {
      extra.correct_options = (q.correct_options || []).filter((x) => x !== i).map((x) => (x > i ? x - 1 : x));
    }
    setOptions(q.options.filter((_, k) => k !== i), extra);
  };

  const moveOption = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= q.options.length) return;
    const next = [...q.options];
    [next[i], next[j]] = [next[j], next[i]];
    setOptions(next);
  };

  const toggleCorrect = (i) => {
    const cur = q.correct_options || [];
    onPatch({ correct_options: cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort((a, b) => a - b) });
  };

  const accepted = q.accepted_answers || [''];
  const setAccepted = (list) => onPatch({ accepted_answers: list });

  return (
    <div className="qt-fields">
      <Select
        label="Question type"
        value={type}
        onChange={(e) => onPatch(typeSwitchPatch(q, e.target.value))}
        data-testid={`question-type-${qi}`}
      >
        {QUESTION_TYPES.map((t) => <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>)}
      </Select>

      {type === 'true_false' && (
        <fieldset className="qt-group">
          <legend>Correct answer</legend>
          <div role="radiogroup" aria-label={`Correct answer for question ${qi + 1}`} className="qt-tf">
            {['True', 'False'].map((label, idx) => {
              const checked = q.correct_option === idx;
              return (
                <button key={label} type="button" role="radio" aria-checked={checked}
                  className="qe-radio qt-tf-btn" onClick={() => onPatch({ options: ['True', 'False'], correct_option: idx })}>
                  {checked ? <CircleCheck aria-hidden="true" /> : <Circle aria-hidden="true" />}
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      {type === 'multi_select' && (
        <fieldset className="qt-group">
          <legend>Options (tick every correct one)</legend>
          {q.options.map((opt, i) => {
            const checked = (q.correct_options || []).includes(i);
            return (
              <div className="qt-row" key={i}>
                <button type="button" role="checkbox" aria-checked={checked} className="qe-radio qt-check"
                  aria-label={`Option ${i + 1} is correct`} onClick={() => toggleCorrect(i)}>
                  {checked ? <SquareCheck aria-hidden="true" /> : <Square aria-hidden="true" />}
                </button>
                <input className="input" type="text" aria-label={`Option ${i + 1}`} placeholder={`Option ${i + 1}`}
                  value={opt} maxLength={OPTION_LIMIT} onChange={(e) => setOption(i, e.target.value)} />
                <Button variant="ghost" size="sm" className="btn-icon" aria-label={`Remove option ${i + 1}`}
                  disabled={q.options.length <= 2} onClick={() => removeOption(i)} icon={<Trash2 size={18} aria-hidden="true" />} />
              </div>
            );
          })}
          <Button variant="secondary" size="sm" disabled={q.options.length >= MAX_OPTIONS} onClick={addOption} icon={<Plus size={16} aria-hidden="true" />}>Add option</Button>
          <ListError>{error}</ListError>
        </fieldset>
      )}

      {type === 'ordering' && (
        <fieldset className="qt-group">
          <legend>Items, written in the correct order</legend>
          <p className="field-hint">Players see these shuffled and must arrange them. Use the arrows to reorder.</p>
          {q.options.map((opt, i) => (
            <div className="qt-row" key={i}>
              <span className="qe-bubble qt-num" aria-hidden="true">{i + 1}</span>
              <input className="input" type="text" aria-label={`Item ${i + 1}`} placeholder={`Item ${i + 1}`}
                value={opt} maxLength={OPTION_LIMIT} onChange={(e) => setOption(i, e.target.value)} />
              <div className="qt-tools">
                <Button variant="secondary" size="sm" className="btn-icon" aria-label={`Move item ${i + 1} up`} disabled={i === 0}
                  onClick={() => moveOption(i, -1)} icon={<ArrowUp size={16} aria-hidden="true" />} />
                <Button variant="secondary" size="sm" className="btn-icon" aria-label={`Move item ${i + 1} down`} disabled={i === q.options.length - 1}
                  onClick={() => moveOption(i, 1)} icon={<ArrowDown size={16} aria-hidden="true" />} />
                <Button variant="ghost" size="sm" className="btn-icon" aria-label={`Remove item ${i + 1}`} disabled={q.options.length <= 2}
                  onClick={() => removeOption(i)} icon={<Trash2 size={16} aria-hidden="true" />} />
              </div>
            </div>
          ))}
          <Button variant="secondary" size="sm" disabled={q.options.length >= MAX_OPTIONS} onClick={addOption} icon={<Plus size={16} aria-hidden="true" />}>Add item</Button>
          <ListError>{error}</ListError>
        </fieldset>
      )}

      {type === 'type_answer' && (
        <fieldset className="qt-group">
          <legend>Accepted answers</legend>
          <p className="field-hint">Matching ignores capital letters, extra spaces and a final full stop. Add alternative spellings.</p>
          {accepted.map((a, i) => (
            <div className="qt-row qt-row-2" key={i}>
              <input className="input" type="text" aria-label={`Accepted answer ${i + 1}`} placeholder={`Accepted answer ${i + 1}`}
                value={a} maxLength={200} onChange={(e) => setAccepted(accepted.map((x, k) => (k === i ? e.target.value : x)))} />
              <Button variant="ghost" size="sm" className="btn-icon" aria-label={`Remove accepted answer ${i + 1}`}
                disabled={accepted.length <= 1} onClick={() => setAccepted(accepted.filter((_, k) => k !== i))} icon={<Trash2 size={18} aria-hidden="true" />} />
            </div>
          ))}
          <Button variant="secondary" size="sm" disabled={accepted.length >= MAX_ACCEPTED} onClick={() => setAccepted([...accepted, ''])} icon={<Plus size={16} aria-hidden="true" />}>Add accepted answer</Button>
          <ListError>{error}</ListError>
        </fieldset>
      )}
    </div>
  );
}
