import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, BarChart3, ShieldCheck, Trophy, ArrowRight, ListChecks } from 'lucide-react';
import AuthDrawer from './AuthDrawer.jsx';
import AppShell from './common/AppShell.jsx';
import { Button, Card, PinInput, AnswerOption, TimerRing, ProgressBar, Alert } from './common/UIComponents.jsx';
import { track } from '../utils/analytics.js';
import OfflineBanner from './common/OfflineBanner.jsx';
import authService from '../services/authService.js';
import { useT } from '../i18n/index.jsx';
import '../styles/globals.css';
import '../styles/pages/landing.css';

const FEATURE_ICONS = [Sparkles, Trophy, ShieldCheck, BarChart3];

export function LandingPage() {
  const navigate = useNavigate();
  const t = useT();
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

    if (!cleanPin) { setRoomPinError(t('landing.pinEmpty')); return; }
    if (cleanPin.length !== 6) { setRoomPinError(t('landing.pinLength')); return; }

    busy.current = true;
    setIsValidatingPin(true);
    try {
      const res = await authService.validateRoomPin(cleanPin);
      if (!res.success) {
        setRoomPinError(res.error || t('landing.pinNotFound'));
        return;
      }
      track('join_game');
      if (!currentUser) openAuth('signin', cleanPin);
      else navigate(`/arena/${cleanPin}`);
    } catch {
      setRoomPinError(t('landing.pinNetwork'));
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
              <p className="lp-kicker">{t('landing.kicker')}</p>
              <h1>{t('landing.title')}</h1>

              <form
                className="lp-join"
                onSubmit={(e) => { e.preventDefault(); joinWithPin(roomPin); }}
                aria-labelledby="lp-join-title"
              >
                <h2 id="lp-join-title">{t('landing.joinTitle')}</h2>
                <OfflineBanner />
                <PinInput
                  value={roomPin}
                  onChange={onPinChange}
                  onComplete={joinWithPin}
                  disabled={isValidatingPin}
                  invalid={!!roomPinError}
                  label={t('landing.pinLabel')}
                />
                <div aria-live="polite">
                  {roomPinError && <Alert variant="error">{roomPinError}</Alert>}
                </div>
                <Button type="submit" id="submit-join-pin-btn" size="lg" block loading={isValidatingPin} iconRight={!isValidatingPin ? <ArrowRight aria-hidden="true" /> : undefined}>
                  {isValidatingPin ? t('landing.checking') : t('landing.join')}
                </Button>
              </form>

              <div className="lp-host-cta">
                <span className="muted">{t('landing.teaching')}</span>
                <Button variant="secondary" onClick={() => openAuth('signin')} icon={<ListChecks aria-hidden="true" />}>
                  {t('landing.host')}
                </Button>
              </div>
            </div>

            <div className="lp-preview stage" role="img" aria-label={t('landing.previewAria')}>
              <div className="lp-preview-top">
                <span className="lp-preview-count">{t('landing.previewCount')}</span>
                <TimerRing seconds={14} total={20} size={52} />
              </div>
              <ProgressBar value={3} max={10} label={t('landing.previewProgress')} />
              <p className="lp-preview-q">{t('landing.previewQ')}</p>
              <div className="opts" aria-hidden="true" inert>
                <AnswerOption letter="A" tabIndex={-1}>{t('landing.previewA')}</AnswerOption>
                <AnswerOption letter="B" tabIndex={-1} selected>{t('landing.previewB')}</AnswerOption>
                <AnswerOption letter="C" tabIndex={-1}>{t('landing.previewC')}</AnswerOption>
                <AnswerOption letter="D" tabIndex={-1}>{t('landing.previewD')}</AnswerOption>
              </div>
            </div>
          </div>
        </section>

        <section className="band band-sheet" aria-labelledby="lp-how">
          <div className="container stack stack-lg">
            <h2 id="lp-how">{t('landing.how')}</h2>
            <div className="lp-how-grid">
              <Card as="div" className="lp-how-card">
                <h3>{t('landing.forHosts')}</h3>
                <ol className="lp-steps">
                  {[1, 2, 3].map((n) => (
                    <li key={n}><div><h4>{t(`landing.host.${n}.title`)}</h4><p className="small">{t(`landing.host.${n}.text`)}</p></div></li>
                  ))}
                </ol>
              </Card>
              <Card as="div" className="lp-how-card">
                <h3>{t('landing.forStudents')}</h3>
                <ol className="lp-steps">
                  {[1, 2, 3].map((n) => (
                    <li key={n}><div><h4>{t(`landing.student.${n}.title`)}</h4><p className="small">{t(`landing.student.${n}.text`)}</p></div></li>
                  ))}
                </ol>
              </Card>
            </div>
          </div>
        </section>

        <section className="band" aria-labelledby="lp-features">
          <div className="container stack stack-lg">
            <h2 id="lp-features">{t('landing.features')}</h2>
            <ul className="lp-features">
              {FEATURE_ICONS.map((Icon, i) => (
                <li key={i} className="lp-feature">
                  <span className="lp-feature-icon"><Icon size={24} aria-hidden="true" /></span>
                  <h3>{t(`landing.f${i + 1}.title`)}</h3>
                  <p className="small">{t(`landing.f${i + 1}.text`)}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="band lp-closing stage" aria-labelledby="lp-closing">
          <div className="container lp-closing-inner">
            <div className="stack">
              <h2 id="lp-closing">{t('landing.closingTitle')}</h2>
              <p className="lede">{t('landing.closingText')}</p>
            </div>
            <div className="cluster">
              <Button variant="highlight" size="lg" onClick={() => openAuth('register')}>{t('landing.createAccount')}</Button>
              <Button variant="secondary" size="lg" onClick={() => openAuth('signin')}>{t('landing.host')}</Button>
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
