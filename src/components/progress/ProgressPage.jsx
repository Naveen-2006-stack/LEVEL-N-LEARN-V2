import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppShell from '../common/AppShell.jsx';
import { Alert, Card, EmptyState, LoadingSkeleton, Select } from '../common/UIComponents.jsx';
import { LevelRing, XpBar, StreakFlame } from './LevelRing.jsx';
import BadgeGrid from './BadgeGrid.jsx';
import { progressGet, semesterOptions } from './progressApi.js';
import '../../styles/globals.css';
import '../../styles/pages/progress.css';

const when = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch { return ''; } };

/** /progress : level ring, XP bar, streak, badge grid and recent games for the semester. */
export default function ProgressPage() {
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
        if (!r.ok) setState({ loading: false, error: r.data?.error || 'Could not load your progress', data: null });
        else { setState({ loading: false, error: '', data: r.data }); if (!semester) setSemester(r.data.semester.key); }
      })
      .catch((e) => { if (e.name !== 'AbortError') setState({ loading: false, error: 'Network error', data: null }); });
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
            <h1>My progress</h1>
            <p>Earn XP for every game and homework, keep your streak, collect badges.</p>
          </div>
          {options.length > 0 && (
            <div className="prog-pickers">
              <Select label="Semester" value={semester} onChange={(e) => setSemester(e.target.value)}>
                {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
              </Select>
            </div>
          )}
        </header>

        <nav aria-label="Progress sections" className="prog-tabs">
          <a href="/progress" aria-current="page" onClick={(e) => e.preventDefault()}>My progress</a>
          <a
            href={courses[0] ? `/progress/course/${encodeURIComponent(courses[0])}` : '/progress/course'}
            onClick={(e) => { e.preventDefault(); navigate(courses[0] ? `/progress/course/${encodeURIComponent(courses[0])}` : '/progress/course'); }}
          >Course leaderboard</a>
        </nav>

        <div aria-live="polite">
          {loading && <LoadingSkeleton count={4} height="72px" />}
          {error && <Alert variant="error" title="Something went wrong">{error}</Alert>}
        </div>

        {data && (
          <>
            <Card as="section" className="prog-hero" aria-label="Level and streak">
              <LevelRing level={data.level} xpIntoLevel={data.xpIntoLevel} xpForNext={data.xpForNext} />
              <div className="prog-hero-main">
                <h2 className="prog-xp"><span id="xp-total">{data.xp}</span> XP</h2>
                <p className="small">{data.gamesPlayed} {data.gamesPlayed === 1 ? 'game' : 'games'} and {data.homeworkCompleted} homework done in {data.semester.label}.</p>
                <XpBar xpIntoLevel={data.xpIntoLevel} xpForNext={data.xpForNext} level={data.level} />
                <StreakFlame {...data.streak} />
              </div>
            </Card>

            <BadgeGrid badges={data.badges} />

            <section aria-labelledby="recent-title">
              <h2 id="recent-title">Recent games</h2>
              {data.recentGames.length === 0 ? (
                <EmptyState title="No games yet" description="Join a quiz with a PIN and your first game will show up here." actionText="Join a quiz" onAction={() => navigate('/dashboard')} />
              ) : (
                <ul className="recent-list">
                  {data.recentGames.map((g) => (
                    <li key={g.sessionId} className="recent-item">
                      <div className="recent-main">
                        <strong>{g.quizTitle || 'Quiz'}</strong>
                        <span className="small">{when(g.at)}{g.course ? ` · ${g.course}` : ''}</span>
                      </div>
                      <span className="recent-stat">{g.rank ? `#${g.rank} of ${g.playerCount}` : '-'}</span>
                      <span className="recent-stat">{g.score} pts</span>
                      <span className="recent-xp">+{g.xp} XP</span>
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
