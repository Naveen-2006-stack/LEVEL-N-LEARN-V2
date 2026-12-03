import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Trash2, BarChart3, ArrowLeft } from 'lucide-react';
import AppShell from '../common/AppShell.jsx';
import { Alert, Badge, Button, Card, EmptyState, Modal, Skeleton, useToast } from '../common/UIComponents.jsx';
import { hwFetch, friendlyError, formatDue } from './hwApi.js';
import '../../styles/globals.css';
import '../../styles/pages/homework.css';

/** /homework: the host's assignments, with a results view per assignment. */
export function HomeworkPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  const [results, setResults] = useState(null);
  const [resErr, setResErr] = useState('');
  const [delTarget, setDelTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await hwFetch('/api/assignments');
    setLoading(false);
    if (!res.ok) { setError(friendlyError(res)); return; }
    setError('');
    setRows(res.data.assignments || []);
  }, []);

  useEffect(() => { load(); }, [load]);

  const openResults = async (id) => {
    setOpenId(id); setResults(null); setResErr('');
    const res = await hwFetch(`/api/assignments/${id}/results`);
    if (!res.ok) { setResErr(friendlyError(res)); return; }
    setResults(res.data);
  };

  const copy = async (url) => {
    try { await navigator.clipboard.writeText(url); toast.success('Link copied.'); } catch { toast.error('Could not copy the link.'); }
  };

  const remove = async () => {
    setDeleting(true);
    const res = await hwFetch(`/api/assignments/${delTarget.id}`, { method: 'DELETE' });
    setDeleting(false);
    if (!res.ok) { toast.error(friendlyError(res)); return; }
    setRows((r) => r.filter((x) => x.id !== delTarget.id));
    if (openId === delTarget.id) { setOpenId(null); setResults(null); }
    setDelTarget(null);
  };

  return (
    <AppShell>
      <div className="hw hw-wide">
        <div className="hw-head">
          <div>
            <h1>Homework</h1>
            <p className="hw-note">Self-paced assignments. Assign a quiz from the dashboard.</p>
          </div>
          <Button variant="secondary" icon={<ArrowLeft />} onClick={() => navigate('/dashboard')}>Dashboard</Button>
        </div>

        {loading && <Skeleton height={80} />}
        {!loading && error && <Alert variant="error" title="Homework is unavailable">{error}</Alert>}
        {!loading && !error && rows.length === 0 && (
          <EmptyState title="No homework yet" description="Use Assign on any quiz in your library to create a link for students." actionText="Go to library" onAction={() => navigate('/dashboard')} />
        )}

        {!loading && rows.length > 0 && (
          <ul className="hw-list">
            {rows.map((a) => (
              <li key={a.id}>
                <Card className="hw-row">
                  <div className="hw-row-main">
                    <h2>{a.title}</h2>
                    <p className="hw-note">
                      Due: {formatDue(a.due_at)} · Code <b>{a.code}</b>
                    </p>
                    <p>
                      <Badge variant="neutral">{a.attempts_completed} submitted</Badge>{' '}
                      <Badge variant="neutral">{a.attempts_started} started</Badge>
                    </p>
                  </div>
                  <div className="hw-row-actions">
                    <Button variant="secondary" icon={<BarChart3 />} onClick={() => openResults(a.id)}>Results</Button>
                    <Button variant="ghost" icon={<Copy />} onClick={() => copy(a.url)} aria-label={`Copy link for ${a.title}`} />
                    <Button variant="ghost" icon={<Trash2 />} onClick={() => setDelTarget(a)} aria-label={`Delete ${a.title}`} />
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal open={openId !== null} onClose={() => setOpenId(null)} title={results?.assignment?.title || 'Results'} size="lg" footer={<Button onClick={() => setOpenId(null)}>Close</Button>}>
        {resErr && <Alert variant="error" title="Could not load results">{resErr}</Alert>}
        {!results && !resErr && <Skeleton height={80} />}
        {results && (
          <div className="hw-results">
            <h3>Students</h3>
            {results.students.length === 0 ? <p className="hw-note">Nobody has started yet.</p> : (
              <div className="hw-table-wrap">
                <table className="hw-table">
                  <thead><tr><th scope="col">Student</th><th scope="col">Score</th><th scope="col">Correct</th><th scope="col">Submitted</th></tr></thead>
                  <tbody>
                    {results.students.map((s) => (
                      <tr key={s.playerId}>
                        <th scope="row">{s.name}</th>
                        <td>{s.score}</td>
                        <td>{s.correct}/{s.total}</td>
                        <td>{s.completedAt ? formatDue(s.completedAt) : `In progress (${s.answered}/${s.total})`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <h3>Per question</h3>
            <ul className="hw-acc">
              {results.perQuestion.map((p) => (
                <li key={p.questionId || p.index}>
                  <span>{p.index + 1}. {p.text}</span>
                  <b>{p.accuracy === null ? 'No answers' : `${p.accuracy}% (${p.correct}/${p.answered})`}</b>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Modal>

      <Modal
        open={!!delTarget}
        onClose={() => !deleting && setDelTarget(null)}
        title="Delete this homework?"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setDelTarget(null)} disabled={deleting}>Cancel</Button>
            <Button variant="danger" onClick={remove} loading={deleting}>Delete</Button>
          </>
        )}
      >
        <p>The link stops working and all student attempts for "{delTarget?.title}" are removed.</p>
      </Modal>
    </AppShell>
  );
}

export default HomeworkPage;
