import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppShell from '../common/AppShell.jsx';
import { Alert, Card, EmptyState, LoadingSkeleton, Select } from '../common/UIComponents.jsx';
import { LevelRing, XpBar, StreakFlame } from './LevelRing.jsx';
import BadgeGrid from './BadgeGrid.jsx';
import { progressGet, semesterOptions } from './progressApi.js';
import { useT } from '../../i18n/index.jsx';
import '../../styles/globals.css';
import '../../styles/pages/progress.css';

const when = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch { return ''; } };

/** /progress : level ring, XP bar, streak, badge grid and recent games for the semester. */
export default function ProgressPage() {
  const t = useT();
  const navigate = useNavigate();
  const [semester, setSemester] = useState('');
  const [courses, setCourses] = useState([]);
  const [state, setState] = useState({ loading: true, error: '', data: null });

  useEffect(() => {
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: true, error: '' }));
    const q = semester ? `?semester=${encodeURIComponent(semester)}` : '';
    progressGet(`/me/progress${q}`, ctrl.signal)
      .then((r) => {
        if (!r.ok) setState({ loading: false, error: r.data?.error || t('prog.loadFail'), data: null });
        else { setState({ loading: false, error: '', data: r.data }); if (!semester) setSemester(r.data.semester.key); }
      })
      .catch((e) => { if (e.name !== 'AbortError') setState({ loading: false, error: t('prog.network'), data: null }); });
    return () => ctrl.abort();
  }, [semester]);

  useEffect(() => {
    const ctrl = new AbortController();
    progressGet('/courses', ctrl.signal).then((r) => { if (r.ok) setCourses(r.data.courses || []); }).catch(() => {});
    return () => ctrl.abort();
  }, []);

  const { loading, error, data } = state;
  const options = semesterOptions(data?.semester?.key || semester);

  return (
    <AppShell>
      <div className="prog">
        <header className="prog-head">
          <div>
            <h1>{t('prog.mine')}</h1>
            <p>{t('prog.lede')}</p>
          </div>
          {options.length > 0 && (
            <div className="prog-pickers">
              <Select label={t('prog.semester')} value={semester} onChange={(e) => setSemester(e.target.value)}>
                {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
              </Select>
            </div>
          )}
        </header>

        <nav aria-label={t('prog.sections')} className="prog-tabs">
          <a href="/progress" aria-current="page" onClick={(e) => e.preventDefault()}>{t('prog.mine')}</a>
          <a
            href={courses[0] ? `/progress/course/${encodeURIComponent(courses[0])}` : '/progress/course'}
            onClick={(e) => { e.preventDefault(); navigate(courses[0] ? `/progress/course/${encodeURIComponent(courses[0])}` : '/progress/course'); }}
          >{t('prog.courseBoard')}</a>
        </nav>

        <div aria-live="polite">
          {loading && <LoadingSkeleton count={4} height="72px" />}
          {error && <Alert variant="error" title={t('prog.wrong')}>{error}</Alert>}
        </div>

        {data && (
          <>
            <Card as="section" className="prog-hero" aria-label={t('prog.levelStreak')}>
              <LevelRing level={data.level} xpIntoLevel={data.xpIntoLevel} xpForNext={data.xpForNext} />
              <div className="prog-hero-main">
                <h2 className="prog-xp"><span id="xp-total">{data.xp}</span> XP</h2>
                <p className="small">{t(data.gamesPlayed === 1 ? 'prog.summary.one' : 'prog.summary.other', { games: data.gamesPlayed, hw: data.homeworkCompleted, semester: data.semester.label })}</p>
                <XpBar xpIntoLevel={data.xpIntoLevel} xpForNext={data.xpForNext} level={data.level} />
                <StreakFlame {...data.streak} />
              </div>
            </Card>

            <BadgeGrid badges={data.badges} />

            <section aria-labelledby="recent-title">
              <h2 id="recent-title">{t('prog.recent')}</h2>
              {data.recentGames.length === 0 ? (
                <EmptyState title={t('prog.noGames')} description={t('prog.noGamesText')} actionText={t('prog.joinQuiz')} onAction={() => navigate('/dashboard')} />
              ) : (
                <ul className="recent-list">
                  {data.recentGames.map((g) => (
                    <li key={g.sessionId} className="recent-item">
                      <div className="recent-main">
                        <strong>{g.quizTitle || t('prog.quiz')}</strong>
                        <span className="small">{when(g.at)}{g.course ? ` · ${g.course}` : ''}</span>
                      </div>
                      <span className="recent-stat">{g.rank ? t('prog.rankOf', { rank: g.rank, count: g.playerCount }) : '-'}</span>
                      <span className="recent-stat">{t('arena.pts', { n: g.score })}</span>
                      <span className="recent-xp">{t('prog.xpGain', { n: g.xp })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
