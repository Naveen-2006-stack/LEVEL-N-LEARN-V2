import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AppShell from '../common/AppShell.jsx';
import { Alert, Card, EmptyState, LoadingSkeleton, Select } from '../common/UIComponents.jsx';
import { progressGet, semesterOptions } from './progressApi.js';
import { useT } from '../../i18n/index.jsx';
import '../../styles/globals.css';
import '../../styles/pages/progress.css';

/** /progress/course/:course : per-course XP leaderboard with a course + semester picker. */
export default function CourseLeaderboard() {
  const t = useT();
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
        else if (!r.ok) setState({ loading: false, error: r.data?.error || t('prog.course.loadFail'), pending: false, data: null });
        else { setState({ loading: false, error: '', pending: false, data: r.data }); if (!semester) setSemester(r.data.semester.key); }
      })
      .catch((e) => { if (e.name !== 'AbortError') setState({ loading: false, error: t('prog.network'), pending: false, data: null }); });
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
            <h1>{course ? t('prog.course.title', { course }) : t('prog.courseBoard')}</h1>
            <p>{t('prog.course.top')}</p>
          </div>
          <div className="prog-pickers">
            <Select label={t('prog.course')} value={course || ''} onChange={(e) => e.target.value && navigate(`/progress/course/${encodeURIComponent(e.target.value)}`)}>
              <option value="">{t('prog.course.choose')}</option>
              {[...new Set([...(course ? [course] : []), ...courses])].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
            {options.length > 0 && (
              <Select label={t('prog.semester')} value={semester} onChange={(e) => setSemester(e.target.value)}>
                {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
              </Select>
            )}
          </div>
        </header>

        <nav aria-label={t('prog.sections')} className="prog-tabs">
          <a href="/progress" onClick={(e) => { e.preventDefault(); navigate('/progress'); }}>{t('prog.mine')}</a>
          <a href={course ? `/progress/course/${encodeURIComponent(course)}` : '/progress/course'} aria-current="page">{t('prog.courseBoard')}</a>
        </nav>

        <div aria-live="polite">
          {!course && <EmptyState title={t('prog.course.pick')} description={courses.length ? t('prog.course.pickText') : t('prog.course.pickEmpty')} />}
          {course && loading && <LoadingSkeleton count={5} height="44px" />}
          {pending && <Alert variant="info" title={t('prog.course.soon')}>{t('prog.course.soonText')}</Alert>}
          {error && <Alert variant="error" title={t('prog.wrong')}>{error}</Alert>}
          {data && data.entries.length === 0 && <EmptyState title={t('prog.noGames')} description={t('prog.course.noneText')} />}
          {data && data.entries.length > 0 && (
            <Card as="section" className="board-card">
              <table className="board">
                <caption className="sr-only">{t('prog.course.caption', { course, semester: data.semester.label })}</caption>
                <thead><tr><th scope="col">{t('prog.course.rank')}</th><th scope="col">{t('prog.course.player')}</th><th scope="col">{t('prog.course.level')}</th><th scope="col" className="num">XP</th></tr></thead>
                <tbody>
                  {data.entries.map((e) => (
                    <tr key={`${e.rank}-${e.name}-${e.xp}`} className={e.isMe ? 'is-me' : undefined} aria-current={e.isMe ? 'true' : undefined}>
                      <td>{e.rank}</td><td className="board-name">{e.name}{e.isMe ? t('prog.course.you') : ''}</td><td>{e.level}</td><td className="num">{e.xp}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.me && !meInTop && (
                <p className="board-me">{t('prog.course.yourRank')} <strong>#{data.me.rank}</strong> {t('prog.course.yourRankRest', { total: data.totalPlayers, xp: data.me.xp })}</p>
              )}
              {!data.me && <p className="board-me small">{t('prog.course.notPlayed')}</p>}
            </Card>
          )}
        </div>
      </div>
    </AppShell>
  );
}
