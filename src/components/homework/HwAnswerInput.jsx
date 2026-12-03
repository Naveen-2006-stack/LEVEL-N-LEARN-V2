import React, { useState } from 'react';
import { ArrowUp, ArrowDown } from 'lucide-react';
import { AnswerOption, Button, TextInput } from '../common/UIComponents.jsx';
import { useT } from '../../i18n/index.jsx';

const LETTERS = 'ABCDEFGH';

/**
 * Small local answer input for all five question types (mcq, true_false,
 * multi_select, type_answer, ordering). Calls onSubmit(answer) once.
 * Remount per question (key it) so state resets.
 */
export default function HwAnswerInput({ question, disabled = false, onSubmit }) {
  const t = useT();
  const type = question.question_type || 'mcq';
  const opts = question.options || [];
  const [single, setSingle] = useState(null);
  const [multi, setMulti] = useState([]);
  const [text, setText] = useState('');
  const [order, setOrder] = useState(() => opts.map((_, i) => i));

  const move = (pos, dir) => {
    const to = pos + dir;
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    [next[pos], next[to]] = [next[to], next[pos]];
    setOrder(next);
  };

  let answer = null;
  let ready = false;
  if (type === 'mcq' || type === 'true_false') { answer = single; ready = single !== null; }
  else if (type === 'multi_select') { answer = [...multi].sort((a, b) => a - b); ready = multi.length > 0; }
  else if (type === 'type_answer') { answer = text.trim(); ready = text.trim().length > 0; }
  else if (type === 'ordering') { answer = order; ready = true; }

  const submit = (e) => { e.preventDefault(); if (ready && !disabled) onSubmit(answer); };

  return (
    <form className="hw-answer" onSubmit={submit}>
      {(type === 'mcq' || type === 'true_false') && (
        <div className="hw-opts" role="group" aria-label={t('hw.choices')}>
          {opts.map((o, i) => (
            <AnswerOption key={i} letter={LETTERS[i] || 'A'} selected={single === i} disabled={disabled} onClick={() => setSingle(i)}>{o}</AnswerOption>
          ))}
        </div>
      )}

      {type === 'multi_select' && (
        <div className="hw-opts" role="group" aria-label={t('common.selectAll')}>
          {opts.map((o, i) => (
            <AnswerOption
              key={i}
              letter={LETTERS[i] || 'A'}
              selected={multi.includes(i)}
              disabled={disabled}
              onClick={() => setMulti((m) => (m.includes(i) ? m.filter((x) => x !== i) : [...m, i]))}
            >
              {o}
            </AnswerOption>
          ))}
        </div>
      )}

      {type === 'type_answer' && (
        <TextInput
          label={t('common.yourAnswer')}
          value={text}
          maxLength={200}
          autoComplete="off"
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
        />
      )}

      {type === 'ordering' && (
        <ol className="hw-order" aria-label={t('common.arrange')}>
          {order.map((optIdx, pos) => (
            <li key={optIdx}>
              <span className="hw-order-num" aria-hidden="true">{pos + 1}</span>
              <span className="hw-order-text">{opts[optIdx]}</span>
              <Button variant="ghost" size="sm" className="btn-icon" icon={<ArrowUp />} aria-label={t('common.moveUp', { text: opts[optIdx] })} disabled={disabled || pos === 0} onClick={() => move(pos, -1)} />
              <Button variant="ghost" size="sm" className="btn-icon" icon={<ArrowDown />} aria-label={t('common.moveDown', { text: opts[optIdx] })} disabled={disabled || pos === order.length - 1} onClick={() => move(pos, 1)} />
            </li>
          ))}
        </ol>
      )}

      <Button type="submit" disabled={!ready || disabled} loading={disabled && ready}>{t('arena.submit')}</Button>
    </form>
  );
}
