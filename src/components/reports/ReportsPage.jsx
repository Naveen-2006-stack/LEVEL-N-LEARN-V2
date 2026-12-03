import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Download, FileSpreadsheet, BarChart3, AlertTriangle } from 'lucide-react';
import authService from '../../services/authService.js';
import AppShell from '../common/AppShell.jsx';
import { Alert, Badge, Button, Card, EmptyState, LoadingSkeleton } from '../common/UIComponents.jsx';
import { exportCsv, exportXlsx } from '../../lib/reportExport.js';
import '../../styles/globals.css';
import '../../styles/pages/reports.css';

async function api(path) {
  const token = authService.getCurrentUser()?.token;
  const res = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok && !json?.code) throw new Error(json?.error || `Request failed (${res.status})`);
  return { status: res.status, json };
}

const fmtDate = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
const fmtSecs = (ms) => (ms == null ? '-' : `${(ms / 1000).toFixed(1)}s`);

function Bar({ pct, tone = 'brand', label }) {
  return (
    <div className="rp-bar" role="img" aria-label={label}>
      <i className={`rp-fill rp-${tone}`} style={{ '--pct': `${Math.max(0, Math.min(100, pct || 0))}%` }} />
    </div>
  );
}

function SessionList() {
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, error: '', rows: [] });
  useEffect(() => {
    let live = true;
    api('/sessions').then(({ json }) => live && setState({ loading: false, error: '', rows: json?.data || [] }))
      .catch((e) => live && setState({ loading: false, error: e.message, rows: [] }));
    return () => { live = false; };
  }, []);
  if (state.loading) return <LoadingSkeleton count={4} height="64px" />;
  if (state.error) return <Alert variant="error" title="Could not load your sessions">{state.error}</Alert>;
  if (!state.rows.length) {
    return <EmptyState icon={BarChart3} title="No sessions yet" description="Host a live quiz and its report will show up here once it ends." actionText="Back to dashboard" onAction={() => navigate('/dashboard')} />;
  }
  return (
    <ul className="rp-list">
      {state.rows.map((s) => (
        <li key={s.id}>
          <Card variant="interactive" className="rp-session">
            <div>
              <h3><Link to={`/reports/${s.id}`}>{s.quizTitle}</Link></h3>
              <p className="rp-meta">{fmtDate(s.date)} - PIN {s.roomPin}</p>
            </div>
            <div className="rp-session-stats">
              <span><b>{s.players}</b> players</span>
              <span><b>{s.avgScore}</b> avg score</span>
              {s.status !== 'completed' && <Badge variant="warning">{s.status}</Badge>}
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function ReportView({ sessionId }) {
  const [state, setState] = useState({ loading: true, error: '', report: null, pending: false });
  const load = useCallback(() => {
    setState({ loading: true, error: '', report: null, pending: false });
    api(`/sessions/${sessionId}/report`)
      .then(({ json }) => {
        if (!json?.success) throw new Error(json?.error || 'Could not load this report.');
        setState({ loading: false, error: '', report: json.data, pending: json.code === 'MIGRATION_PENDING' });
      })
      .catch((e) => setState({ loading: false, error: e.message, report: null, pending: false }));
  }, [sessionId]);
  useEffect(() => { load(); }, [load]);

  if (state.loading) return <LoadingSkeleton count={5} height="56px" />;
  if (state.error) return <Alert variant="error" title="Report unavailable">{state.error}</Alert>;
  const { report } = state;
  const s = report.session;

  return (
    <div className="rp">
      <header className="rp-head">
        <div>
          <h1>{s.quizTitle}</h1>
          <p className="rp-meta">{fmtDate(s.endTime || s.startTime)} - PIN {s.roomPin}</p>
        </div>
        <div className="rp-actions">
          <Button variant="secondary" icon={<Download />} onClick={() => exportCsv(report)}>Export CSV</Button>
          <Button variant="secondary" icon={<FileSpreadsheet />} onClick={() => exportXlsx(report)}>Export Excel</Button>
        </div>
      </header>

      {state.pending && (
        <Alert variant="warning" title="Per-question detail needs a database update">
          Answer-level reports are not available yet. Scores and players are shown below.
        </Alert>
      )}

      <div className="rp-kpis">
        <Card className="rp-kpi"><span className="stat-label">Players</span><b className="stat-value">{s.players}</b></Card>
        <Card className="rp-kpi"><span className="stat-label">Average score</span><b className="stat-value">{s.avgScore}</b></Card>
        <Card className="rp-kpi"><span className="stat-label">Questions</span><b className="stat-value">{s.totalQuestions}</b></Card>
      </div>

      {report.answersAvailable && report.mostMissed.length > 0 && (
        <section aria-labelledby="rp-missed">
          <h2 id="rp-missed">Most missed questions</h2>
          <ol className="rp-missed">
            {report.mostMissed.map((q) => (
              <li key={q.index}>
                <span className="rp-q-text">Q{q.index + 1}. {q.text}</span>
                <Bar pct={q.accuracy} tone="danger" label={`${q.accuracy}% correct`} />
                <span className="rp-pct">{q.accuracy}% correct</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {report.answersAvailable && (
        <section aria-labelledby="rp-questions">
          <h2 id="rp-questions">Question accuracy</h2>
          <ul className="rp-qs">
            {report.questions.map((q) => (
              <li key={q.index}>
                <Card className="rp-q">
                  <div className="rp-q-head">
                    <h3>Q{q.index + 1}. {q.text}</h3>
                    <span className="rp-pct">{q.accuracy == null ? 'No answers' : `${q.accuracy}%`}</span>
                  </div>
                  <Bar pct={q.accuracy || 0} tone={q.accuracy != null && q.accuracy < 50 ? 'danger' : 'success'} label={q.accuracy == null ? 'No answers' : `${q.accuracy}% correct`} />
                  <p className="rp-meta">{q.correctCount} of {q.attempts} correct - avg time {fmtSecs(q.avgTimeMs)} - answer: {q.correctAnswer}</p>
                  {q.distribution.length > 0 && (
                    <details>
                      <summary>Answer distribution</summary>
                      <ul className="rp-dist">
                        {q.distribution.map((d) => (
                          <li key={d.label} className={d.correct ? 'is-correct' : ''}>
                            <span className="rp-dist-label">{d.label}{d.correct ? ' (correct)' : ''}</span>
                            <Bar pct={q.attempts ? (d.count / q.attempts) * 100 : 0} tone={d.correct ? 'success' : 'muted'} label={`${d.count} answers`} />
                            <span className="rp-dist-n">{d.count}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="rp-students">
        <h2 id="rp-students">Students</h2>
        <div className="rp-table-wrap">
          <table className="rp-table">
            <thead>
              <tr><th scope="col">Name</th><th scope="col">Score</th><th scope="col">Correct</th><th scope="col">Avg time</th><th scope="col">Violations</th></tr>
            </thead>
            <tbody>
              {report.students.map((st, i) => (
                <tr key={st.playerId || i}>
                  <th scope="row">{st.name}</th>
                  <td>{st.score}</td>
                  <td>{st.correctCount == null ? '-' : `${st.correctCount}/${st.total}`}</td>
                  <td>{fmtSecs(st.avgTimeMs)}</td>
                  <td>{st.violations > 0 ? <span className="rp-flag"><AlertTriangle size={14} aria-hidden="true" /> {st.violations}</span> : 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function ReportsPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  return (
    <AppShell>
      <div className="rp-page">
        <Button variant="ghost" size="sm" icon={<ArrowLeft />} onClick={() => navigate(sessionId ? '/reports' : '/dashboard')}>
          {sessionId ? 'All sessions' : 'Dashboard'}
        </Button>
        {sessionId ? <ReportView sessionId={sessionId} /> : (
          <div className="rp">
            <header className="rp-head"><div><h1>Session reports</h1><p className="rp-meta">Results from the quizzes you have hosted.</p></div></header>
            <SessionList />
          </div>
        )}
      </div>
    </AppShell>
  );
}
