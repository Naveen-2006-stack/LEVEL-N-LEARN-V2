import React, { useEffect, useMemo, useState, useRef } from 'react';
import { ArrowUp, ArrowDown, X, PartyPopper } from 'lucide-react';
import authService from '../../services/authService.js';
import { Alert, AnswerOption, Button, Card, ProgressBar, LoadingSkeleton } from '../common/UIComponents.jsx';
import { isAnswerCorrect, describeCorrectAnswer, QUESTION_TYPE_LABELS } from '../../shared/questionTypes.js';
import '../../styles/globals.css';
import '../../styles/pages/practice.css';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/** Deterministic non-identity shuffle so ordering questions never start solved. */
function scramble(n, seed) {
  const order = Array.from({ length: n }, (_, i) => i);
  let s = seed + n * 31;
  for (let i = n - 1; i > 0; i -= 1) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (n > 1 && order.every((v, i) => v === i)) order.reverse();
  return order;
}

/**
 * Local answer input for mcq / true_false / multi_select / type_answer / ordering.
 * (Swap for components/arena/AnswerInput.jsx once that exists.)
 * value shapes match src/shared/questionTypes.js.
 */
function PracticeAnswerInput({ q, value, onChange, disabled }) {
  const type = q.question_type || 'mcq';
  const opts = q.options || [];
  const move = (pos, dir) => {
    const next = [...value];
    const to = pos + dir;
    if (to < 0 || to >= next.length) return;
    [next[pos], next[to]] = [next[to], next[pos]];
    onChange(next);
  };

  if (type === 'type_answer') {
    return (
      <div className="pr-type">
        <label htmlFor="pr-typed">Your answer</label>
        <input id="pr-typed" className="input" type="text" autoComplete="off" value={value || ''} disabled={disabled}
          onChange={(e) => onChange(e.target.value)} />
      </div>
    );
  }
  if (type === 'ordering') {
    return (
      <ol className="pr-order" aria-label="Arrange in the correct order">
        {value.map((optIdx, pos) => (
          <li key={optIdx}>
            <span className="pr-order-n" aria-hidden="true">{pos + 1}</span>
            <span className="pr-order-text">{opts[optIdx]}</span>
            <span className="pr-order-btns">
              <Button variant="ghost" size="sm" aria-label={`Move "${opts[optIdx]}" up`} icon={<ArrowUp />} disabled={disabled || pos === 0} onClick={() => move(pos, -1)} />
              <Button variant="ghost" size="sm" aria-label={`Move "${opts[optIdx]}" down`} icon={<ArrowDown />} disabled={disabled || pos === value.length - 1} onClick={() => move(pos, 1)} />
            </span>
          </li>
        ))}
      </ol>
    );
  }
  const multi = type === 'multi_select';
  return (
    <div className="pr-opts" role={multi ? 'group' : 'radiogroup'} aria-label={multi ? 'Select all that apply' : 'Choose one'}>
      {opts.map((text, i) => {
        const selected = multi ? value.includes(i) : value === i;
        return (
          <AnswerOption key={i} letter={LETTERS[i] || 'A'} selected={selected} disabled={disabled}
            onClick={() => onChange(multi ? (selected ? value.filter((v) => v !== i) : [...value, i]) : i)}>
            {text}
          </AnswerOption>
        );
      })}
    </div>
  );
}

const initialValue = (q, seed) => {
  const type = q.question_type || 'mcq';
  if (type === 'multi_select') return [];
  if (type === 'ordering') return scramble((q.options || []).length, seed);
  if (type === 'type_answer') return '';
  return null;
};
const hasInput = (q, v) => {
  const type = q.question_type || 'mcq';
  if (type === 'multi_select') return v.length > 0;
  if (type === 'type_answer') return String(v).trim().length > 0;
  if (type === 'ordering') return true;
  return v !== null;
};

export default function PracticeMode({ sessionId, onClose }) {
  const [load, setLoad] = useState({ loading: true, error: '', data: null });
  const [queue, setQueue] = useState([]);      // question objects still to get right
  const [value, setValue] = useState(null);
  const [result, setResult] = useState(null);  // null | { ok, q }
  const [done, setDone] = useState(0);
  const [startTotal, setStartTotal] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const headingRef = useRef(null);

  useEffect(() => {
    let live = true;
    const token = authService.getCurrentUser()?.token;
    fetch(`/api/sessions/${sessionId}/my-review`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          const msg = json?.code === 'MIGRATION_PENDING' ? 'Practice needs a database update that has not been applied yet.' : (json?.error || 'Could not load your review.');
          throw new Error(msg);
        }
        return json.data;
      })
      .then((data) => {
        if (!live) return;
        const missed = data.questions.filter((x) => !x.isCorrect).map((x) => x.question);
        setLoad({ loading: false, error: '', data });
        setQueue(missed);
        setStartTotal(missed.length);
        if (missed[0]) setValue(initialValue(missed[0], 1));
      })
      .catch((e) => live && setLoad({ loading: false, error: e.message, data: null }));
    return () => { live = false; };
  }, [sessionId]);

  const current = queue[0];
  useEffect(() => { headingRef.current?.focus(); }, [current, result]);

  const feedbackText = useMemo(() => (result && !result.ok ? describeCorrectAnswer(result.q) : ''), [result]);

  const check = () => {
    const ok = isAnswerCorrect(current, value);
    setAttempts((n) => n + 1);
    setResult({ ok, q: current });
  };
  const next = () => {
    const rest = queue.slice(1);
    const nextQueue = result.ok ? rest : [...rest, current];
    if (result.ok) setDone((n) => n + 1);
    setQueue(nextQueue);
    setResult(null);
    if (nextQueue[0]) setValue(initialValue(nextQueue[0], attempts + 2));
  };

  let body;
  if (load.loading) body = <LoadingSkeleton count={3} height="56px" />;
  else if (load.error) body = <Alert variant="error" title="Practice unavailable">{load.error}</Alert>;
  else if (startTotal === 0) {
    body = (
      <div className="pr-done"><PartyPopper size={36} aria-hidden="true" /><h2 tabIndex={-1} ref={headingRef}>Nothing to practise</h2><p>You got every question right in this session.</p></div>
    );
  } else if (!current) {
    body = (
      <div className="pr-done"><PartyPopper size={36} aria-hidden="true" /><h2 tabIndex={-1} ref={headingRef}>All caught up</h2>
        <p role="status">You got all {startTotal} missed {startTotal === 1 ? 'question' : 'questions'} right in {attempts} {attempts === 1 ? 'try' : 'tries'}.</p></div>
    );
  } else {
    body = (
      <>
        <ProgressBar value={done} max={startTotal} label="Practice progress" />
        <p className="pr-count" aria-live="polite">{done} of {startTotal} mastered{queue.length > 0 ? ` - ${queue.length} left` : ''}</p>
        <Card className="pr-card">
          <span className="pr-type-label">{QUESTION_TYPE_LABELS[current.question_type || 'mcq']}</span>
          <h2 className="pr-q" tabIndex={-1} ref={headingRef}>{current.question_text}</h2>
          {current.image_url && <img className="pr-img" src={current.image_url} alt="" />}
          <PracticeAnswerInput q={current} value={value} onChange={setValue} disabled={!!result} />
          <div aria-live="polite" className="pr-feedback">
            {result && (result.ok
              ? <Alert variant="success" title="Correct">Nice work.</Alert>
              : <Alert variant="error" title="Not quite">The answer is: {feedbackText}. This one will come back.</Alert>)}
          </div>
          <div className="pr-actions">
            {result
              ? <Button onClick={next}>{result.ok && queue.length === 1 ? 'Finish' : 'Next'}</Button>
              : <Button disabled={!hasInput(current, value)} onClick={check}>Check answer</Button>}
          </div>
        </Card>
      </>
    );
  }

  return (
    <div className="pr-overlay" role="dialog" aria-modal="true" aria-label="Practice what you missed">
      <div className="pr-shell">
        <header className="pr-head">
          <h1>Practice what you missed</h1>
          <Button variant="ghost" icon={<X />} onClick={onClose}>Close</Button>
        </header>
        {body}
        {!load.loading && (load.error || !current) && <div className="pr-actions"><Button variant="secondary" onClick={onClose}>Back to results</Button></div>}
      </div>
    </div>
  );
}
