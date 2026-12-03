import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, XCircle, Clock } from 'lucide-react';
import authService from '../../services/authService.js';
import AppShell from '../common/AppShell.jsx';
import AuthDrawer from '../AuthDrawer.jsx';
import { Alert, Button, Card, ProgressBar, Skeleton } from '../common/UIComponents.jsx';
import HwAnswerInput from './HwAnswerInput.jsx';
import { hwFetch, friendlyError, formatDue, saveReturnTo } from './hwApi.js';
import '../../styles/globals.css';
import '../../styles/pages/homework.css';

/**
 * HomeworkPlayer: /hw/:code. Self-paced, one attempt per student, one question at a time.
 * The server scores everything; this component only renders what it is given.
 */
export function HomeworkPlayer() {
  const { code } = useParams();
  const navigate = useNavigate();
  const user = authService.getCurrentUser();
  const [phase, setPhase] = useState('loading'); // loading | auth | error | intro | play | result
  const [error, setError] = useState('');
  const [info, setInfo] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [idx, setIdx] = useState(0);
  const [feedback, setFeedback] = useState(null); // { isCorrect, correctAnswer }
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [authOpen, setAuthOpen] = useState(false);
  const answered = useRef(new Set());
  const base = `/api/hw/${encodeURIComponent(code)}`;

  const fail = (res) => { setError(friendlyError(res)); setPhase('error'); };

  useEffect(() => {
    if (!user) { saveReturnTo(`/hw/${code}`); setPhase('auth'); return undefined; }
    let live = true;
    (async () => {
      const res = await hwFetch(base);
      if (!live) return;
      if (res.status === 401) { saveReturnTo(`/hw/${code}`); setPhase('auth'); return; }
      if (!res.ok) { fail(res); return; }
      setInfo(res.data);
      if (res.data.attempt?.completed) {
        const fin = await hwFetch(`${base}/finish`, { method: 'POST' });
        if (!live) return;
        if (fin.ok) { setResult(fin.data); setPhase('result'); return; }
      }
      setPhase('intro');
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const finish = useCallback(async () => {
    setBusy(true);
    const res = await hwFetch(`${base}/finish`, { method: 'POST' });
    setBusy(false);
    if (!res.ok) { fail(res); return; }
    setResult(res.data);
    setPhase('result');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const start = async () => {
    setBusy(true);
    const res = await hwFetch(`${base}/start`, { method: 'POST' });
    setBusy(false);
    if (!res.ok) { fail(res); return; }
    const qs = res.data.questions || [];
    answered.current = new Set((res.data.answered || []).map((a) => a.questionIndex));
    setQuestions(qs);
    const next = qs.findIndex((_, i) => !answered.current.has(i));
    if (res.data.completed || next === -1) { await finish(); return; }
    setIdx(next);
    setFeedback(null);
    setPhase('play');
  };

  const submitAnswer = async (answer) => {
    setBusy(true);
    const res = await hwFetch(`${base}/answer`, { method: 'POST', body: { questionIndex: idx, answer } });
    setBusy(false);
    if (!res.ok) {
      if (res.data?.code === 'ALREADY_ANSWERED') { answered.current.add(idx); setFeedback({ isCorrect: null }); return; }
      fail(res);
      return;
    }
    answered.current.add(idx);
    setFeedback({ isCorrect: res.data.isCorrect, correctAnswer: res.data.correctAnswer });
  };

  const next = () => {
    if (idx + 1 >= questions.length) { finish(); return; }
    setIdx(idx + 1);
    setFeedback(null);
  };

  const q = questions[idx];
  const closed = info?.closed;
  const attemptStarted = info?.attempt?.started;

  return (
    <AppShell>
      <div className="hw">
        {phase === 'loading' && <Card><Skeleton height={28} width="60%" /><Skeleton height={16} style={{ marginTop: 12 }} /></Card>}

        {phase === 'auth' && (
          <Card className="hw-card">
            <h1>Homework</h1>
            <p>Sign in to open this homework. You will come straight back to it.</p>
            <Button onClick={() => setAuthOpen(true)}>Sign in</Button>
            <AuthDrawer isOpen={authOpen} onClose={() => setAuthOpen(false)} initialTab="signin" />
          </Card>
        )}

        {phase === 'error' && (
          <Card className="hw-card">
            <Alert variant="error" title="We couldn't open this homework">{error}</Alert>
            <Button variant="secondary" onClick={() => navigate('/dashboard')}>Back to dashboard</Button>
          </Card>
        )}

        {phase === 'intro' && info && (
          <Card className="hw-card" as="section" aria-labelledby="hw-title">
            <p className="hw-kicker">Homework</p>
            <h1 id="hw-title">{info.title}</h1>
            <dl className="hw-facts">
              <div><dt>Questions</dt><dd>{info.questionCount}</dd></div>
              <div><dt>Due</dt><dd><Clock size={16} aria-hidden="true" /> {formatDue(info.dueAt)}</dd></div>
            </dl>
            <p className="hw-note">You get one attempt. Each answer is final once you submit it, and you can finish any time before the deadline.</p>
            {closed && !attemptStarted && <Alert variant="warning" title="Closed">This homework is past its due date.</Alert>}
            <Button size="lg" onClick={start} loading={busy} disabled={closed && !attemptStarted}>
              {attemptStarted ? 'Continue' : 'Start homework'}
            </Button>
          </Card>
        )}

        {phase === 'play' && q && (
          <section className="hw-play" aria-label="Homework question">
            <ProgressBar value={idx + (feedback ? 1 : 0)} max={questions.length} label="Homework progress" />
            <p className="hw-count">Question {idx + 1} of {questions.length}</p>
            <Card className="hw-card">
              <h2 className="hw-q">{q.question_text}</h2>
              {q.image_url && <img className="hw-img" src={q.image_url} alt="" />}
              {!feedback && <HwAnswerInput key={idx} question={q} disabled={busy} onSubmit={submitAnswer} />}
              <div aria-live="polite">
                {feedback && (
                  <div className={`hw-feedback ${feedback.isCorrect ? 'is-correct' : 'is-wrong'}`}>
                    {feedback.isCorrect === null
                      ? <p>This question was already answered.</p>
                      : feedback.isCorrect
                        ? <p><CheckCircle2 aria-hidden="true" /> Correct</p>
                        : <p><XCircle aria-hidden="true" /> Not quite</p>}
                    {feedback.correctAnswer && !feedback.isCorrect && <p className="hw-correct-text">Correct answer: {feedback.correctAnswer}</p>}
                    <Button onClick={next} loading={busy}>{idx + 1 >= questions.length ? 'Finish' : 'Next question'}</Button>
                  </div>
                )}
              </div>
            </Card>
          </section>
        )}

        {phase === 'result' && result && (
          <Card className="hw-card" as="section" aria-labelledby="hw-result">
            <p className="hw-kicker">Submitted</p>
            <h1 id="hw-result" tabIndex={-1}>{result.correct} of {result.total} correct</h1>
            <p className="hw-score">{result.score} points</p>
            {Array.isArray(result.review) ? (
              <ol className="hw-review">
                {result.review.map((r) => (
                  <li key={r.index} className={r.isCorrect ? 'is-correct' : 'is-wrong'}>
                    <span className="hw-review-mark">{r.isCorrect ? <CheckCircle2 aria-label="Correct" /> : <XCircle aria-label={r.answered ? 'Wrong' : 'Not answered'} />}</span>
                    <span><b>{r.text}</b><br />Answer: {r.correctAnswer}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="hw-note">Correct answers are not shown for this homework{info?.settings?.showAnswersAfter === 'due' ? ' until the deadline passes' : ''}.</p>
            )}
            <Button variant="secondary" onClick={() => navigate('/dashboard')}>Back to dashboard</Button>
          </Card>
        )}
      </div>
    </AppShell>
  );
}

export default HomeworkPlayer;
