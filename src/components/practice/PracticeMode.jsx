import React, { useEffect, useMemo, useState, useRef } from 'react';
import { ArrowUp, ArrowDown, X, PartyPopper } from 'lucide-react';
import authService from '../../services/authService.js';
import { Alert, AnswerOption, Button, Card, ProgressBar, LoadingSkeleton } from '../common/UIComponents.jsx';
import { isAnswerCorrect, describeCorrectAnswer } from '../../shared/questionTypes.js';
import { useT } from '../../i18n/index.jsx';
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
  const t = useT();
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
        <label htmlFor="pr-typed">{t('common.yourAnswer')}</label>
        <input id="pr-typed" className="input" type="text" autoComplete="off" value={value || ''} disabled={disabled}
          onChange={(e) => onChange(e.target.value)} />
      </div>
    );
  }
  if (type === 'ordering') {
    return (
      <ol className="pr-order" aria-label={t('common.arrange')}>
        {value.map((optIdx, pos) => (
          <li key={optIdx}>
            <span className="pr-order-n" aria-hidden="true">{pos + 1}</span>
            <span className="pr-order-text">{opts[optIdx]}</span>
            <span className="pr-order-btns">
              <Button variant="ghost" size="sm" aria-label={t('common.moveUp', { text: opts[optIdx] })} icon={<ArrowUp />} disabled={disabled || pos === 0} onClick={() => move(pos, -1)} />
              <Button variant="ghost" size="sm" aria-label={t('common.moveDown', { text: opts[optIdx] })} icon={<ArrowDown />} disabled={disabled || pos === value.length - 1} onClick={() => move(pos, 1)} />
            </span>
          </li>
        ))}
      </ol>
    );
  }
  const multi = type === 'multi_select';
  return (
    <div className="pr-opts" role={multi ? 'group' : 'radiogroup'} aria-label={multi ? t('common.selectAll') : t('common.chooseOne')}>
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
  const t = useT();
  const [load, setLoad] = useState({ loading: true, error: '', unavailable: false, data: null });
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
          // 403 / 409 / 503 (and a pending migration) mean "not available right now", not a failure.
          if ([403, 409, 503].includes(res.status) || json?.code === 'MIGRATION_PENDING') {
            const e = new Error('unavailable');
            e.unavailable = true;
            throw e;
          }
          throw new Error(json?.error || t('practice.loadFail'));
        }
        return json.data;
      })
      .then((data) => {
        if (!live) return;
        const missed = data.questions.filter((x) => !x.isCorrect).map((x) => x.question);
        setLoad({ loading: false, error: '', unavailable: false, data });
        setQueue(missed);
        setStartTotal(missed.length);
        if (missed[0]) setValue(initialValue(missed[0], 1));
      })
      .catch((e) => live && setLoad({ loading: false, error: e.unavailable ? '' : (e.message || t('practice.loadFail')), unavailable: !!e.unavailable, data: null }));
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
  else if (load.unavailable) body = <Alert variant="info" title={t('practice.notReadyTitle')}>{t('practice.notReady')}</Alert>;
  else if (load.error) body = <Alert variant="error" title={t('practice.unavailableTitle')}>{load.error}</Alert>;
  else if (startTotal === 0) {
    body = (
      <div className="pr-done"><PartyPopper size={36} aria-hidden="true" /><h2 tabIndex={-1} ref={headingRef}>{t('practice.nothingTitle')}</h2><p>{t('practice.nothingText')}</p></div>
    );
  } else if (!current) {
    body = (
      <div className="pr-done"><PartyPopper size={36} aria-hidden="true" /><h2 tabIndex={-1} ref={headingRef}>{t('practice.caughtUpTitle')}</h2>
        <p role="status">{t('practice.caughtUpText', { total: startTotal, attempts })}</p></div>
    );
  } else {
    body = (
      <>
        <ProgressBar value={done} max={startTotal} label={t('practice.progress')} />
        <p className="pr-count" aria-live="polite">{t('practice.mastered', { done, total: startTotal, left: queue.length })}</p>
        <Card className="pr-card">
          <span className="pr-type-label">{t(`qtype.${current.question_type || 'mcq'}`)}</span>
          <h2 className="pr-q" tabIndex={-1} ref={headingRef}>{current.question_text}</h2>
          {current.image_url && <img className="pr-img" src={current.image_url} alt="" />}
          <PracticeAnswerInput q={current} value={value} onChange={setValue} disabled={!!result} />
          <div aria-live="polite" className="pr-feedback">
            {result && (result.ok
              ? <Alert variant="success" title={t('arena.feedback.correct')}>{t('practice.correctNice')}</Alert>
              : <Alert variant="error" title={t('arena.feedback.wrong')}>{t('practice.answerIs', { answer: feedbackText })}</Alert>)}
          </div>
          <div className="pr-actions">
            {result
              ? <Button onClick={next}>{result.ok && queue.length === 1 ? t('practice.finish') : t('practice.next')}</Button>
              : <Button disabled={!hasInput(current, value)} onClick={check}>{t('practice.check')}</Button>}
          </div>
        </Card>
      </>
    );
  }

  return (
    <div className="pr-overlay" role="dialog" aria-modal="true" aria-label={t('practice.title')}>
      <div className="pr-shell">
        <header className="pr-head">
          <h1>{t('practice.title')}</h1>
          <Button variant="ghost" icon={<X />} onClick={onClose}>{t('common.close')}</Button>
        </header>
        {body}
        {!load.loading && (load.error || load.unavailable || !current) && <div className="pr-actions"><Button variant="secondary" onClick={onClose}>{t('practice.back')}</Button></div>}
      </div>
    </div>
  );
}
