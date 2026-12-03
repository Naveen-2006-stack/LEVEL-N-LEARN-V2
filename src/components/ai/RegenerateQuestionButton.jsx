import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Alert, Button, Modal, Select, useToast } from '../common/UIComponents.jsx';
import { loadAiSource } from './aiSourceStore.js';
import { BLOOM_OPTIONS, DIFFICULTY_OPTIONS } from './AiFromFilePanel.jsx';
import '../../styles/pages/ai.css';

const LETTERS = ['A', 'B', 'C', 'D'];

/**
 * "Regenerate with AI" icon button for one question in the editor.
 * Asks the server for a single new question, shows it and replaces the
 * question only after the user confirms.
 * Props: quizId, token, title (quiz title, used as topic), question, allQuestions, onReplace(fields)
 */
export function RegenerateQuestionButton({ quizId, token, title, question, allQuestions = [], onReplace }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(null);
  const [difficulty, setDifficulty] = useState('medium');
  const [bloomLevel, setBloomLevel] = useState('understand');
  const [stored, setStored] = useState(null);

  const start = () => {
    const s = loadAiSource(quizId);
    setStored(s);
    setDifficulty(question?.difficulty_tier || 'medium');
    setBloomLevel(s?.bloomLevel || 'understand');
    setDraft(null); setError(''); setOpen(true);
  };

  const run = async () => {
    setBusy(true); setError(''); setDraft(null);
    try {
      const res = await fetch('/api/quizzes/generate/question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          token,
          topic: (title || '').trim() || undefined,
          ...(stored?.sourceText ? { sourceText: stored.sourceText, sourceName: stored.sourceName || undefined } : {}),
          difficulty, bloomLevel,
          avoid: allQuestions.map((x) => x.question_text).filter(Boolean).slice(0, 50),
          existing: question?.question_text ? { question_text: question.question_text } : undefined,
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success || !result.data?.question) throw new Error(result.error || 'The AI service did not return a question.');
      setDraft(result.data.question);
    } catch (err) {
      setError(err.message || 'Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    if (!draft) return;
    const options = [...draft.options];
    while (options.length < 4) options.push('');
    onReplace?.({
      question_text: draft.question_text,
      options: options.slice(0, 4),
      correct_option: draft.correct_option,
      difficulty_tier: draft.difficulty_tier || difficulty,
    });
    setOpen(false);
    toast.success('Question replaced. Save the quiz to keep it.');
  };

  return (
    <>
      <Button variant="secondary" size="sm" className="btn-icon" aria-label="Regenerate question with AI" title="Regenerate with AI"
        onClick={start} icon={<Sparkles size={18} aria-hidden="true" />} />
      <Modal
        open={open}
        onClose={() => { if (!busy) setOpen(false); }}
        title="Regenerate this question"
        dismissOnBackdrop={!busy}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            {draft
              ? <><Button variant="secondary" onClick={run} loading={busy}>Try another</Button><Button onClick={confirm}>Replace question</Button></>
              : <Button icon={<Sparkles />} onClick={run} loading={busy}>{busy ? 'Writing' : 'Generate'}</Button>}
          </>
        )}
      >
        <div className="ai-regen-pop">
          <p className="small">
            {stored?.sourceText
              ? `Uses the source text from ${stored.sourceName || 'this quiz'}.`
              : 'No source file is remembered for this quiz, so the new question is based on the quiz title.'}
          </p>
          <div className="ai-file-row">
            <Select label="Difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value)} disabled={busy}>
              {DIFFICULTY_OPTIONS.filter(([v]) => v !== 'mixed').map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
            <Select label="Thinking level" value={bloomLevel} onChange={(e) => setBloomLevel(e.target.value)} disabled={busy}>
              {BLOOM_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </div>
          <div aria-live="polite">
            {error && <Alert variant="error" title="Could not regenerate">{error}</Alert>}
            {draft && (
              <div className="ai-regen-old" data-testid="regen-draft">
                <h4>New question</h4>
                <strong>{draft.question_text}</strong>
                <ul>
                  {draft.options.map((o, i) => <li key={i} data-correct={i === draft.correct_option}>{LETTERS[i]}. {o}{i === draft.correct_option ? ' (correct)' : ''}</li>)}
                </ul>
              </div>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}

export default RegenerateQuestionButton;
