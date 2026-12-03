import React, { useEffect, useRef } from 'react';
import { X, Users, Trophy } from 'lucide-react';
import { Button, Avatar } from '../common/UIComponents.jsx';
import QrJoin from './QrJoin.jsx';
import { useT } from '../../i18n/index.jsx';
import '../../styles/pages/projector.css';

const LETTERS = ['A', 'B', 'C', 'D'];
const SLOTS = ['a', 'b', 'c', 'd'];
const displayName = (email) => String(email || 'Player').split('@')[0] || 'Player';

/**
 * Full-screen host view for a classroom projector. Purely presentational: it reads
 * state Arena already holds (props) and opens no realtime subscription. Fullscreen API
 * is best effort; the overlay is already fixed full-viewport, so it works without it.
 * Esc leaves (browser fullscreen exit fires fullscreenchange; otherwise we catch keydown).
 */
export function ProjectorView({
  pin, status, players, question, questionIndex, total, timeLeft, totalSeconds, stats, leaderboard, onClose,
}) {
  const t = useT();
  const rootRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const el = rootRef.current;
    let enteredFullscreen = false;
    try {
      if (el?.requestFullscreen && !document.fullscreenElement) {
        el.requestFullscreen().then(() => { enteredFullscreen = true; }).catch(() => { /* fallback: overlay only */ });
      }
    } catch { /* unsupported */ }
    const onFs = () => { if (!document.fullscreenElement && enteredFullscreen) closeRef.current?.(); };
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current?.(); };
    document.addEventListener('fullscreenchange', onFs);
    window.addEventListener('keydown', onKey);
    el?.focus();
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      window.removeEventListener('keydown', onKey);
      try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch { /* ignore */ }
    };
  }, []);

  const names = Object.values(players || {});
  const options = question?.options || [];
  const counts = stats && stats.questionIndex === questionIndex ? stats.counts : [];
  const answered = counts.reduce((a, b) => a + (b || 0), 0);
  const maxCount = Math.max(1, ...counts.map((c) => c || 0));
  const timeUp = timeLeft <= 0;

  let body;
  if (status === 'lobby' || status === 'connecting') {
    body = (
      <div className="pj-lobby">
        <div className="pj-lobby-main">
          <p className="pj-kicker">{t('pj.joinAt')}</p>
          <div className="pj-pin"><span className="sr-only">{t('arena.lobby.pinLabel')} </span>{pin}</div>
          <p className="pj-count" role="status"><Users aria-hidden="true" /> {t(names.length === 1 ? 'pj.players.one' : 'pj.players.other', { count: names.length })}</p>
          <div className="pj-chips">
            {names.slice(0, 24).map((p, i) => (
              <span className="pj-chip" key={`${p}-${i}`}><Avatar name={p} size={36} /><span>{displayName(p)}</span></span>
            ))}
          </div>
        </div>
        <QrJoin pin={pin} size={320} className="pj-qr" />
      </div>
    );
  } else if (status === 'completed') {
    const top = leaderboard.slice(0, 3);
    body = (
      <div className="pj-final">
        <Trophy className="pj-trophy" aria-hidden="true" />
        <h2>{t('pj.final')}</h2>
        {top.length === 0 ? <p>{t('arena.final.noScores')}</p> : (
          <ol className="pj-board pj-board-final">
            {leaderboard.slice(0, 8).map((p, i) => (
              <li key={p.playerId || i} className={i < 3 ? `is-top is-top-${i + 1}` : ''}>
                <span className="rank">{i + 1}</span>
                <span className="name">{displayName(p.username)}</span>
                <span className="pts">{p.score}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  } else {
    body = (
      <div className="pj-question">
        <div className="pj-qhead">
          <span className="pj-qn">{t('arena.question.progress', { n: questionIndex + 1, total: total || '?' })}</span>
          <span className={`pj-timer${timeLeft <= 5 && !timeUp ? ' is-urgent' : ''}`} role="timer" aria-label={t('arena.timer.secondsLeft', { seconds: Math.max(0, timeLeft) })}>
            {Math.max(0, timeLeft)}
          </span>
        </div>
        <h2 className="pj-qtext">{question?.question_text || t('arena.question.loading')}</h2>
        <div className="pj-bars" role="list" aria-label={t('pj.counts')}>
          {options.map((opt, i) => {
            const c = counts[i] || 0;
            return (
              <div className={`pj-bar opt-${SLOTS[i % 4]}`} role="listitem" key={i} aria-label={t('pj.bar', { letter: LETTERS[i] || i + 1, count: c })}>
                <span className="pj-bar-letter">{LETTERS[i] || i + 1}</span>
                <span className="pj-bar-main">
                  <span className="pj-bar-text">{opt}</span>
                  <span className="pj-bar-track"><i style={{ '--pct': `${(c / maxCount) * 100}%` }} /></span>
                </span>
                <span className="pj-bar-count">{c}</span>
              </div>
            );
          })}
        </div>
        <p className="pj-answered" role="status">{t('pj.answered', { n: answered, total: stats?.totalPlayers ?? names.length })}</p>
        {timeUp && leaderboard.length > 0 && (
          <section className="pj-between" aria-labelledby="pj-between-title">
            <h3 id="pj-between-title">{t('arena.leaderboard')}</h3>
            <ol className="pj-board">
              {leaderboard.slice(0, 5).map((p, i) => (
                <li key={p.playerId || i}>
                  <span className="rank">{i + 1}</span>
                  <span className="name">{displayName(p.username)}</span>
                  <span className="pts">{p.score}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="pj-root" ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('pj.view')} data-testid="projector-view">
      <div className="pj-top">
        <span className="pj-brand">PIN <b>{pin}</b></span>
        <Button size="sm" variant="secondary" icon={<X />} onClick={onClose} id="projector-exit-btn">{t('pj.exit')}</Button>
      </div>
      {body}
    </div>
  );
}

export default ProjectorView;
