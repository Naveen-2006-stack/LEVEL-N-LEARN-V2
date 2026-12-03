import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AppShell from '../common/AppShell.jsx';
import { Alert, Card, EmptyState, LoadingSkeleton, Select } from '../common/UIComponents.jsx';
import { progressGet, semesterOptions } from './progressApi.js';
import '../../styles/globals.css';
import '../../styles/pages/progress.css';

/** /progress/course/:course : per-course XP leaderboard with a course + semester picker. */
export default function CourseLeaderboard() {
  const { course } = useParams();
  const navigate = useNavigate();
  const [courses, setCourses] = useState([]);
  const [semester, setSemester] = useState('');
  const [state, setState] = useState({ loading: true, error: '', pending: false, data: null });

  useEffect(() => {
    const ctrl = new AbortController();
    progressGet('/courses', ctrl.signal).then((r) => { if (r.ok) setCourses(r.data.courses || []); }).catch(() => {});
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    if (!course) { setState({ loading: false, error: '', pending: false, data: null }); return undefined; }
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: true, error: '' }));
    const q = semester ? `?semester=${encodeURIComponent(semester)}` : '';
    progressGet(`/courses/${encodeURIComponent(course)}/leaderboard${q}`, ctrl.signal)
      .then((r) => {
        if (r.data?.code === 'MIGRATION_PENDING') setState({ loading: false, error: '', pending: true, data: null });
        else if (!r.ok) setState({ loading: false, error: r.data?.error || 'Could not load the leaderboard', pending: false, data: null });
        else { setState({ loading: false, error: '', pending: false, data: r.data }); if (!semester) setSemester(r.data.semester.key); }
      })
      .catch((e) => { if (e.name !== 'AbortError') setState({ loading: false, error: 'Network error', pending: false, data: null }); });
    return () => ctrl.abort();
  }, [course, semester]);

  const { loading, error, pending, data } = state;
  const options = semesterOptions(data?.semester?.key || semester);
  const meInTop = data?.entries?.some((e) => e.isMe);

  return (
    <AppShell>
      <div className="prog">
        <header className="prog-head">
          <div>
            <h1>{course ? `${course} leaderboard` : 'Course leaderboard'}</h1>
            <p>Top 50 by XP this semester.</p>
          </div>
          <div className="prog-pickers">
            <Select label="Course" value={course || ''} onChange={(e) => e.target.value && navigate(`/progress/course/${encodeURIComponent(e.target.value)}`)}>
              <option value="">Choose a course</option>
              {[...new Set([...(course ? [course] : []), ...courses])].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
            {options.length > 0 && (
              <Select label="Semester" value={semester} onChange={(e) => setSemester(e.target.value)}>
                {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
              </Select>
            )}
          </div>
        </header>

        <nav aria-label="Progress sections" className="prog-tabs">
          <a href="/progress" onClick={(e) => { e.preventDefault(); navigate('/progress'); }}>My progress</a>
          <a href={course ? `/progress/course/${encodeURIComponent(course)}` : '/progress/course'} aria-current="page">Course leaderboard</a>
        </nav>

        <div aria-live="polite">
          {!course && <EmptyState title="Pick a course" description={courses.length ? 'Choose one of your courses above.' : 'Courses appear here once you play or host quizzes that have a course set.'} />}
          {course && loading && <LoadingSkeleton count={5} height="44px" />}
          {pending && <Alert variant="info" title="Coming soon">Course leaderboards need a database update. Please check back later.</Alert>}
          {error && <Alert variant="error" title="Something went wrong">{error}</Alert>}
          {data && data.entries.length === 0 && <EmptyState title="No games yet" description="Nobody has played a quiz from this course this semester." />}
          {data && data.entries.length > 0 && (
            <Card as="section" className="board-card">
              <table className="board">
                <caption className="sr-only">{course} leaderboard, {data.semester.label}</caption>
                <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Level</th><th scope="col" className="num">XP</th></tr></thead>
                <tbody>
                  {data.entries.map((e) => (
                    <tr key={`${e.rank}-${e.name}-${e.xp}`} className={e.isMe ? 'is-me' : undefined} aria-current={e.isMe ? 'true' : undefined}>
                      <td>{e.rank}</td><td className="board-name">{e.name}{e.isMe ? ' (you)' : ''}</td><td>{e.level}</td><td className="num">{e.xp}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.me && !meInTop && (
                <p className="board-me">Your rank: <strong>#{data.me.rank}</strong> of {data.totalPlayers} with {data.me.xp} XP</p>
              )}
              {!data.me && <p className="board-me small">You have not played in this course this semester.</p>}
            </Card>
          )}
        </div>
      </div>
    </AppShell>
  );
}
