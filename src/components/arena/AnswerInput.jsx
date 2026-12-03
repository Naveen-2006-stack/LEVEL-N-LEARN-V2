import React, { useEffect, useState } from 'react';
import { ArrowUp, ArrowDown } from 'lucide-react';
import { AnswerOption, Button } from '../common/UIComponents.jsx';
import { useT } from '../../i18n/index.jsx';
import '../../styles/pages/question-types.css';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
// The shared option palette only defines four colours; wrap for longer lists.
const letterFor = (i) => LETTERS[i % 4];

/**
 * Renders the answer control for one question of any type.
 * Props:
 *   question   - served question (no answer key): { question_type, options } (ordering options arrive pre-shuffled)
 *   disabled   - input locked (host, answered, time up)
 *   answered   - the player has submitted
 *   feedback   - result after answering: { isCorrect, correctOption, correctOptions, correctAnswerText }
 *   submitted  - what this player submitted (number | number[] | string | null)
 *   onSubmit   - (answer) => void
 *   resetKey   - changes per question so local drafts reset
 *   describedBy - id of the hint element, linked to the options group
 */
export default function AnswerInput({ question, disabled, answered, feedback, submitted, onSubmit, resetKey, describedBy }) {
  const t = useT();
  const type = question?.question_type || 'mcq';
  const options = question?.options || [];
  const revealed = !!feedback;

  const [picked, setPicked] = useState([]);
  const [text, setText] = useState('');
  const [order, setOrder] = useState([]);

  useEffect(() => {
    setPicked([]);
    setText('');
    // Options arrive already shuffled by the server; answers are indexes into the options as shown.
    setOrder(options.map((_, i) => i));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, question?.id, options.length]);

  if (!question) return null;

  if (type === 'mcq' || type === 'true_false') {
    const correctIdx = feedback
      ? (feedback.correctOption ?? (feedback.isCorrect ? submitted : null))
      : null;
    return (
      <div className="opts arena-options" role="group" aria-label={t('arena.question.options')} aria-describedby={describedBy}>
        {options.map((option, idx) => {
          const isSelected = submitted === idx;
          const isCorrect = revealed && correctIdx === idx;
          const isWrong = revealed && isSelected && !feedback.isCorrect;
          const dimmed = revealed ? !isCorrect && !isWrong : (answered && !isSelected) || disabled;
          return (
            <AnswerOption
              key={idx}
              letter={letterFor(idx)}
              data-option-index={idx}
              className="arena-option-btn"
              selected={isSelected && !revealed}
              correct={isCorrect}
              wrong={isWrong}
              dimmed={dimmed}
              aria-disabled={disabled || answered || undefined}
              onClick={() => { if (!disabled && !answered) onSubmit(idx); }}
            >
              {option}
            </AnswerOption>
          );
        })}
      </div>
    );
  }

  const locked = disabled || answered;

  if (type === 'multi_select') {
    const shown = answered && Array.isArray(submitted) ? submitted : picked;
    const correctSet = revealed && Array.isArray(feedback.correctOptions) ? feedback.correctOptions : null;
    const toggle = (i) => setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
    return (
      <div className="ai-wrap">
        <div className="opts arena-options" role="group" aria-label={t('common.selectAll')} aria-describedby={describedBy}>
          {options.map((option, idx) => {
            const isSel = shown.includes(idx);
            const isCorrect = correctSet ? correctSet.includes(idx) : false;
            const isWrong = !!correctSet && isSel && !isCorrect;
            return (
              <AnswerOption
                key={idx}
                letter={letterFor(idx)}
                data-option-index={idx}
                className="arena-option-btn"
                selected={isSel && !revealed}
                correct={isCorrect}
                wrong={isWrong}
                dimmed={revealed ? !isCorrect && !isWrong : locked && !isSel}
                aria-disabled={locked || undefined}
                onClick={() => { if (!locked) toggle(idx); }}
              >
                {option}
              </AnswerOption>
            );
          })}
        </div>
        {!locked && (
          <Button onClick={() => onSubmit([...picked].sort((a, b) => a - b))} disabled={picked.length === 0}>{t('arena.submit')}</Button>
        )}
        {revealed && feedback.correctAnswerText && <p className="ai-reveal">{t('common.correctAnswer', { answer: feedback.correctAnswerText })}</p>}
      </div>
    );
  }

  if (type === 'type_answer') {
    return (
      <form className="ai-wrap" onSubmit={(e) => { e.preventDefault(); if (!locked && text.trim()) onSubmit(text.trim()); }}>
        <label className="sr-only" htmlFor="arena-type-answer" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{t('common.yourAnswer')}</label>
        <input
          id="arena-type-answer"
          className="ai-text"
          type="text"
          autoComplete="off"
          autoCapitalize="off"
          maxLength={200}
          placeholder={t('common.typeAnswerPh')}
          aria-describedby={describedBy}
          value={answered && typeof submitted === 'string' ? submitted : text}
          onChange={(e) => setText(e.target.value)}
          disabled={locked}
        />
        {!locked && <Button type="submit" disabled={!text.trim()}>{t('arena.submit')}</Button>}
        {revealed && !feedback.isCorrect && feedback.correctAnswerText && <p className="ai-reveal">{t('common.correctAnswer', { answer: feedback.correctAnswerText })}</p>}
      </form>
    );
  }

  if (type === 'ordering') {
    const shownOrder = answered && Array.isArray(submitted) ? submitted : order;
    const move = (pos, dir) => setOrder((o) => {
      const j = pos + dir;
      if (j < 0 || j >= o.length) return o;
      const next = [...o];
      [next[pos], next[j]] = [next[j], next[pos]];
      return next;
    });
    return (
      <div className="ai-wrap">
        <ol className="ai-list" aria-label={t('common.arrange')} aria-describedby={describedBy}>
          {shownOrder.map((optIdx, pos) => (
            <li className="ai-item" key={optIdx}>
              <AnswerOption letter={letterFor(pos)} className="arena-option-btn" disabled tabIndex={-1} dimmed={locked && !revealed}
                aria-label={t('common.position', { n: pos + 1, text: options[optIdx] })}>
                {options[optIdx]}
              </AnswerOption>
              {!locked && (
                <div className="ai-move">
                  <Button variant="secondary" size="sm" className="btn-icon" aria-label={t('common.moveUp', { text: options[optIdx] })} disabled={pos === 0}
                    onClick={() => move(pos, -1)} icon={<ArrowUp size={18} aria-hidden="true" />} />
                  <Button variant="secondary" size="sm" className="btn-icon" aria-label={t('common.moveDown', { text: options[optIdx] })} disabled={pos === shownOrder.length - 1}
                    onClick={() => move(pos, 1)} icon={<ArrowDown size={18} aria-hidden="true" />} />
                </div>
              )}
            </li>
          ))}
        </ol>
        {!locked && <Button onClick={() => onSubmit([...order])}>{t('common.submitOrder')}</Button>}
        {revealed && feedback.correctAnswerText && <p className="ai-reveal">{t('common.correctOrder', { answer: feedback.correctAnswerText })}</p>}
      </div>
    );
  }

  return null;
}
