import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, BarChart3, ShieldCheck, Trophy, ArrowRight, ListChecks } from 'lucide-react';
import AuthDrawer from './AuthDrawer.jsx';
import AppShell from './common/AppShell.jsx';
import { Button, Card, PinInput, AnswerOption, TimerRing, ProgressBar, Alert } from './common/UIComponents.jsx';
import { track } from '../utils/analytics.js';
import OfflineBanner from './common/OfflineBanner.jsx';
import authService from '../services/authService.js';
import '../styles/globals.css';
import '../styles/pages/landing.css';

const HOST_STEPS = [
  { title: 'Create or generate', text: 'Write your questions, or paste notes or a topic and let AI draft a quiz you can edit.' },
  { title: 'Share the PIN', text: 'Start a session. Students join from any phone or laptop with a 6-digit PIN.' },
  { title: 'Watch live results', text: 'See who answered, how the class is doing and the leaderboard as it happens.' },
];
const STUDENT_STEPS = [
  { title: 'Enter the PIN', text: 'Type the 6-digit PIN your lecturer shows on screen.' },
  { title: 'Sign in with SRMIST email', text: 'Use your campus email so your results are saved to your name.' },
  { title: 'Answer and climb', text: 'Pick an answer before the timer runs out. Faster correct answers score more.' },
];
const FEATURES = [
  { icon: Sparkles, title: 'AI quiz generation', text: 'Turn lecture notes or a topic into a ready-to-edit set of questions in seconds.' },
  { icon: Trophy, title: 'Live leaderboard', text: 'Rankings update after every question so the whole room stays in the game.' },
  { icon: ShieldCheck, title: 'Fair play checks', text: 'Switching tabs during a question is detected and shown to the host.' },
  { icon: BarChart3, title: 'Per-question results', text: 'See which questions the class got wrong to know what to revisit.' },
];

export function LandingPage() {
  const navigate = useNavigate();
  const currentUser = authService.getCurrentUser();

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState('signin');
  const [roomPin, setRoomPin] = useState('');
  const [roomPinError, setRoomPinError] = useState('');
  const [isValidatingPin, setIsValidatingPin] = useState(false);
  const busy = useRef(false);

  const openAuth = (tab = 'signin', pendingPin = '') => {
    if (currentUser) {
      navigate(pendingPin ? `/arena/${pendingPin}` : '/dashboard');
    } else {
      setDrawerTab(tab);
      setIsDrawerOpen(true);
    }
  };

  const joinWithPin = async (pinValue) => {
    if (busy.current) return;
    const cleanPin = (pinValue || '').replace(/\D/g, '');
    setRoomPinError('');

    if (!cleanPin) { setRoomPinError('Enter the 6-digit PIN shown on your lecturer’s screen.'); return; }
    if (cleanPin.length !== 6) { setRoomPinError('A quiz PIN has 6 digits.'); return; }

    busy.current = true;
    setIsValidatingPin(true);
    try {
      const res = await authService.validateRoomPin(cleanPin);
      if (!res.success) {
        setRoomPinError(res.error || 'No active quiz was found for this PIN. Check the number and try again.');
        return;
      }
      track('join_game');
      if (!currentUser) openAuth('signin', cleanPin);
      else navigate(`/arena/${cleanPin}`);
    } catch {
      setRoomPinError('Could not reach the quiz. Check your connection and try again.');
    } finally {
      busy.current = false;
      setIsValidatingPin(false);
    }
  };

  const onPinChange = (v) => { setRoomPin(v); if (roomPinError) setRoomPinError(''); };

  return (
    <>
      <AppShell onOpenAuth={openAuth}>
        <section className="lp-hero">
          <div className="container lp-hero-grid">
            <div className="lp-hero-copy">
              <p className="lp-kicker">Live quizzes for SRMIST classrooms</p>
              <h1>Join a quiz with a PIN. Host one in minutes.</h1>

              <form
                className="lp-join"
                onSubmit={(e) => { e.preventDefault(); joinWithPin(roomPin); }}
                aria-labelledby="lp-join-title"
              >
                <h2 id="lp-join-title">Have a PIN? Join now</h2>
                <OfflineBanner />
                <PinInput
                  value={roomPin}
                  onChange={onPinChange}
                  onComplete={joinWithPin}
                  disabled={isValidatingPin}
                  invalid={!!roomPinError}
                  label="Quiz PIN"
                />
                <div aria-live="polite">
                  {roomPinError && <Alert variant="error">{roomPinError}</Alert>}
                </div>
                <Button type="submit" id="submit-join-pin-btn" size="lg" block loading={isValidatingPin} iconRight={!isValidatingPin ? <ArrowRight aria-hidden="true" /> : undefined}>
                  {isValidatingPin ? 'Checking PIN...' : 'Join quiz'}
                </Button>
              </form>

              <div className="lp-host-cta">
                <span className="muted">Teaching a class?</span>
                <Button variant="secondary" onClick={() => openAuth('signin')} icon={<ListChecks aria-hidden="true" />}>
                  Host a quiz
                </Button>
              </div>
            </div>

            <div className="lp-preview stage" role="img" aria-label="Preview of a live quiz question with four answer options">
              <div className="lp-preview-top">
                <span className="lp-preview-count">Question 3 of 10</span>
                <TimerRing seconds={14} total={20} size={52} />
              </div>
              <ProgressBar value={3} max={10} label="Quiz progress" />
              <p className="lp-preview-q">Which data structure uses first in, first out order?</p>
              <div className="opts" aria-hidden="true">
                <AnswerOption letter="A" tabIndex={-1}>Stack</AnswerOption>
                <AnswerOption letter="B" tabIndex={-1} selected>Queue</AnswerOption>
                <AnswerOption letter="C" tabIndex={-1}>Binary tree</AnswerOption>
                <AnswerOption letter="D" tabIndex={-1}>Hash map</AnswerOption>
              </div>
            </div>
          </div>
        </section>

        <section className="band band-sheet" aria-labelledby="lp-how">
          <div className="container stack stack-lg">
            <h2 id="lp-how">How it works</h2>
            <div className="lp-how-grid">
              <Card as="div" className="lp-how-card">
                <h3>For hosts</h3>
                <ol className="lp-steps">
                  {HOST_STEPS.map((s) => (
                    <li key={s.title}><div><h4>{s.title}</h4><p className="small">{s.text}</p></div></li>
                  ))}
                </ol>
              </Card>
              <Card as="div" className="lp-how-card">
                <h3>For students</h3>
                <ol className="lp-steps">
                  {STUDENT_STEPS.map((s) => (
                    <li key={s.title}><div><h4>{s.title}</h4><p className="small">{s.text}</p></div></li>
                  ))}
                </ol>
              </Card>
            </div>
          </div>
        </section>

        <section className="band" aria-labelledby="lp-features">
          <div className="container stack stack-lg">
            <h2 id="lp-features">Built for the lecture hall</h2>
            <ul className="lp-features">
              {FEATURES.map(({ icon: Icon, title, text }) => (
                <li key={title} className="lp-feature">
                  <span className="lp-feature-icon"><Icon size={24} aria-hidden="true" /></span>
                  <h3>{title}</h3>
                  <p className="small">{text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="band lp-closing stage" aria-labelledby="lp-closing">
          <div className="container lp-closing-inner">
            <div className="stack">
              <h2 id="lp-closing">Ready for your next class?</h2>
              <p className="lede">Sign in with your SRMIST email to host a quiz, or enter a PIN above to join one.</p>
            </div>
            <div className="cluster">
              <Button variant="highlight" size="lg" onClick={() => openAuth('register')}>Create an account</Button>
              <Button variant="secondary" size="lg" onClick={() => openAuth('signin')}>Host a quiz</Button>
            </div>
          </div>
        </section>
      </AppShell>

      <AuthDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        initialTab={drawerTab}
        pendingRoomPin={roomPin}
      />
    </>
  );
}

export default LandingPage;
