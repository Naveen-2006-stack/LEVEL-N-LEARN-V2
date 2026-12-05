import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Sparkles, Plus, Play, Pencil, Trash2, Search, ShieldAlert, BookOpen, RefreshCw, BarChart3, Copy, Share2, Shuffle,
} from 'lucide-react';
import authService from '../services/authService.js';
import AppShell from './common/AppShell.jsx';
import {
  Button, Card, Alert, Badge, Skeleton, EmptyState, Modal, PinInput,
  TextInput, Select, useToast,
} from './common/UIComponents.jsx';
import QuizEditor from './QuizEditor.jsx';
import { track } from '../utils/analytics.js';
import AssignDialog from './homework/AssignDialog.jsx';
import AiFromFilePanel from './ai/AiFromFilePanel.jsx';
import { saveAiSource } from './ai/aiSourceStore.js';
import '../styles/globals.css';
import '../styles/pages/dashboard.css';
import '../styles/pages/bank.css';
import ShareDialog from './bank/ShareDialog.jsx';

/**
 * HostDashboard: the host workspace. Join a quiz with a PIN, create or generate
 * quizzes, browse the library and host a live room. The live lobby and game
 * screens live in Arena.jsx.
 */
export function HostDashboard() {
  const navigate = useNavigate();
  const toast = useToast();
  const currentUser = authService.getCurrentUser();
  const token = currentUser?.token;

  // Library
  const [quizzes, setQuizzes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // 'all' | 'mine' | 'shared'
  const [tagFilter, setTagFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [shareTarget, setShareTarget] = useState(null);
  const [duplicatingId, setDuplicatingId] = useState(null);
  const loadSeq = useRef(0);

  // Join
  const [joinPin, setJoinPin] = useState('');
  const [joinStatus, setJoinStatus] = useState('idle'); // idle | validating | error
  const [joinError, setJoinError] = useState('');
  const joining = useRef(false);

  // Generate with AI
  const [genOpen, setGenOpen] = useState(false);
  const [topic, setTopic] = useState('');
  const [numQuestions, setNumQuestions] = useState('5');
  const [aiOpts, setAiOpts] = useState({ sourceText: '', sourceName: '', difficulty: 'mixed', bloomLevel: 'understand' });
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState('');
  const generatingRef = useRef(false);

  // Editor
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingQuizId, setEditingQuizId] = useState(null);

  // Host + delete
  const [hostingId, setHostingId] = useState(null);
  const hostingRef = useRef(false);
  const [assignTarget, setAssignTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);

  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const isSuperAdmin = currentUser?.role === 'super_admin';
  const displayName = currentUser?.name
    || currentUser?.user_metadata?.full_name
    || (currentUser?.email ? currentUser.email.split('@')[0] : '');

  const fetchQuizzes = useCallback(async ({ silent = false } = {}) => {
    const seq = ++loadSeq.current;
    if (!silent) setLoading(true);
    setLoadError('');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch('/api/quizzes?limit=100', { signal: ctrl.signal, headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const data = await res.json();
      if (seq !== loadSeq.current || !mounted.current) return; // a newer load superseded this one
      if (!res.ok || !data.success) throw new Error(data.error || `Request failed (${res.status})`);
      setQuizzes(Array.isArray(data.quizzes) ? data.quizzes : []);
    } catch (e) {
      if (seq !== loadSeq.current || !mounted.current) return;
      setLoadError(e.name === 'AbortError' ? 'The server took too long to respond' : (e.message || 'Network error'));
    } finally {
      clearTimeout(timer);
      if (seq === loadSeq.current && mounted.current) setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchQuizzes(); }, [fetchQuizzes]);

  const canManage = useCallback(
    (q) => isSuperAdmin || (!!q.creator_id && q.creator_id === currentUser?.id) || q.shared_role === 'cohost',
    [isSuperAdmin, currentUser?.id],
  );
  const isOwnerOrAdmin = useCallback(
    (q) => isSuperAdmin || (!!q.creator_id && q.creator_id === currentUser?.id),
    [isSuperAdmin, currentUser?.id],
  );
  const canDuplicate = (q) => isOwnerOrAdmin(q) || !!q.shared_role;

  const allTags = useMemo(() => Array.from(new Set(quizzes.flatMap((q) => q.tags || []))).sort(), [quizzes]);
  const allCourses = useMemo(() => Array.from(new Set(quizzes.map((q) => q.course).filter(Boolean))).sort(), [quizzes]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return quizzes.filter((q) => {
      if (filter === 'mine' && !(q.creator_id && q.creator_id === currentUser?.id)) return false;
      if (filter === 'shared' && !q.shared_role) return false;
      if (tagFilter && !(q.tags || []).includes(tagFilter)) return false;
      if (courseFilter && q.course !== courseFilter) return false;
      if (!term) return true;
      return `${q.title || ''} ${q.topic || ''} ${q.course || ''} ${(q.tags || []).join(' ')}`.toLowerCase().includes(term);
    });
  }, [quizzes, search, filter, tagFilter, courseFilter, currentUser?.id]);

  // KPIs: only what the quiz list actually tells us.
  const totalQuestions = quizzes.reduce((n, q) => n + (Number(q.count) || 0), 0);
  const mineCount = quizzes.filter((q) => q.creator_id && q.creator_id === currentUser?.id).length;

  const openEditor = (id = null) => { setEditingQuizId(id); setEditorOpen(true); };

  const handleQuizSaved = (saved) => {
    fetchQuizzes({ silent: true });
    toast.success(`Saved "${saved?.title || 'quiz'}".`);
  };

  /* ---- Join ---- */
  const handleJoin = async (e) => {
    e?.preventDefault();
    if (joining.current) return;
    if (!joinPin) { setJoinStatus('error'); setJoinError('Enter your quiz PIN.'); return; }
    if (joinPin.length !== 6) { setJoinStatus('error'); setJoinError('Please enter a valid 6-digit quiz PIN.'); return; }
    joining.current = true;
    setJoinStatus('validating');
    setJoinError('');
    try {
      const res = await authService.validateRoomPin(joinPin);
      if (!mounted.current) return;
      if (!res.success) {
        setJoinStatus('error');
        setJoinError(res.error || 'No active quiz was found for this PIN.');
        return;
      }
      navigate(`/arena/${joinPin}`);
    } catch {
      if (!mounted.current) return;
      setJoinStatus('error');
      setJoinError('Unable to connect to the quiz. Please try again.');
    } finally {
      joining.current = false;
    }
  };

  /* ---- Generate ---- */
  const openGenerate = () => { setGenError(''); setGenOpen(true); };
  const closeGenerate = () => { if (!generatingRef.current) setGenOpen(false); };

  const handleGenerate = async (e) => {
    e.preventDefault();
    const cleanTopic = topic.trim() || (aiOpts.sourceName || '').replace(/\.[^.]+$/, '');
    if ((!cleanTopic && !aiOpts.sourceText) || generatingRef.current) return;
    generatingRef.current = true;
    setGenerating(true);
    setGenError('');
    try {
      const res = await fetch('/api/quizzes/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          token, topic: cleanTopic, numQuestions: parseInt(numQuestions, 10),
          difficulty: aiOpts.difficulty, bloomLevel: aiOpts.bloomLevel,
          ...(aiOpts.sourceText ? { sourceText: aiOpts.sourceText, sourceName: aiOpts.sourceName } : {}),
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success && result.data?.quiz) {
        const q = result.data.quiz;
        saveAiSource(q.id, aiOpts);
        if (mounted.current) {
          setQuizzes((prev) => [
            { id: q.id, title: q.title, count: result.data.questionCount, topic: cleanTopic, creator_id: currentUser?.id },
            ...prev.filter((p) => p.id !== q.id),
          ]);
          setTopic('');
          setAiOpts((o) => ({ ...o, sourceText: '', sourceName: '' }));
          setGenOpen(false);
        }
        toast.success(`Created "${q.title}".`);
        fetchQuizzes({ silent: true });
      } else if (mounted.current) {
        setGenError(result.error || 'The quiz generator did not return a quiz. Try again, or use a more specific topic.');
      }
    } catch (err) {
      if (mounted.current) setGenError(err.message || 'Network error. Check your connection and try again.');
    } finally {
      generatingRef.current = false;
      if (mounted.current) setGenerating(false);
    }
  };

  /* ---- Host live ---- */
  const handleHostRoom = async (quiz) => {
    if (hostingRef.current) return;
    hostingRef.current = true;
    setHostingId(quiz.id);
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ token, quizId: quiz.id }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) {
        toast.error(`Could not start the room: ${result.error || 'unknown error'}.`);
        return;
      }
      const pin = result.data?.roomPin;
      if (!pin) {
        toast.error('Could not start the room: the server did not return a PIN.');
        return;
      }
      track('host_game');
      navigate(`/arena/${pin}`);
    } catch (err) {
      toast.error(`Could not start the room: ${err.message}`);
    } finally {
      hostingRef.current = false;
      if (mounted.current) setHostingId(null);
    }
  };

  /* ---- Question Swap (question-swap): blank room, players write the questions ---- */
  const handleHostSwap = async () => {
    if (hostingRef.current) return;
    hostingRef.current = true;
    setHostingId('swap');
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ token, mode: 'swap' }),
      });
      const result = await res.json().catch(() => ({}));
      const pin = result.data?.roomPin;
      if (!res.ok || !result.success || !pin) {
        toast.error(`Could not open a Question Swap room: ${result.error || 'unknown error'}.`);
        return;
      }
      track('host_swap');
      navigate(`/arena/${pin}`);
    } catch (err) {
      toast.error(`Could not open a Question Swap room: ${err.message}`);
    } finally {
      hostingRef.current = false;
      if (mounted.current) setHostingId(null);
    }
  };

  /* ---- Duplicate ---- */
  const handleDuplicate = async (quiz) => {
    if (duplicatingId) return;
    setDuplicatingId(quiz.id);
    try {
      const res = await fetch(`/api/quizzes/${quiz.id}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'unknown error');
      toast.success(`Created "${data.data?.title || 'copy'}".`);
      fetchQuizzes({ silent: true });
    } catch (err) {
      toast.error(`Could not duplicate the quiz: ${err.message}.`);
    } finally {
      if (mounted.current) setDuplicatingId(null);
    }
  };

  /* ---- Delete ---- */
  const confirmDelete = async () => {
    if (!deleteTarget || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      const res = await fetch(`/api/quizzes/${deleteTarget.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setQuizzes((prev) => prev.filter((q) => q.id !== deleteTarget.id));
        toast.success(`Deleted "${deleteTarget.title}".`);
        setDeleteTarget(null);
      } else {
        toast.error(`Could not delete the quiz: ${data.error || 'unknown error'}.`);
      }
    } catch (err) {
      toast.error(`Could not delete the quiz: ${err.message}`);
    } finally {
      deletingRef.current = false;
      if (mounted.current) setDeleting(false);
    }
  };

  const kpis = [
    { label: 'Quizzes in your library', value: quizzes.length },
    { label: 'Total questions', value: totalQuestions },
    ...(currentUser?.id ? [{ label: 'Created by you', value: mineCount }] : []),
  ];

  return (
    <AppShell>
      <div className="dash">
        <header className="dash-head">
          <div>
            <h1>{displayName ? `Welcome back, ${displayName}` : 'Welcome back'}</h1>
            <p>Host a quiz for your class, or join one with a PIN.</p>
          </div>
          <div className="dash-actions">
            <Button variant="secondary" onClick={() => navigate('/homework')}>Homework</Button>
            <Button id="create-manual-quiz-btn" variant="secondary" icon={<Plus />} onClick={() => openEditor(null)}>New quiz</Button>
            <Button id="generate-ai-quiz-btn" icon={<Sparkles />} onClick={openGenerate}>Generate with AI</Button>
            <Button id="host-swap-btn" variant="secondary" icon={<Shuffle />} onClick={handleHostSwap} loading={hostingId === 'swap'} title="Open a blank room where players write the questions">Question Swap</Button>
            <Button variant="ghost" icon={<BarChart3 />} onClick={() => navigate('/reports')}>Reports</Button>
            {isSuperAdmin && (
              <Button variant="ghost" icon={<ShieldAlert />} onClick={() => navigate('/admin-console')}>Admin console</Button>
            )}
          </div>
        </header>

        <Card className="dash-join" as="section" aria-labelledby="join-title">
          <div>
            <h2 id="join-title">Join a quiz</h2>
            <p>Type the 6-digit PIN shown on your host's screen.</p>
          </div>
          <form className="dash-join-form" onSubmit={handleJoin} noValidate>
            <div className="dash-join-row">
              <PinInput
                value={joinPin}
                onChange={(v) => { setJoinPin(v); setJoinError(''); setJoinStatus('idle'); }}
                invalid={joinStatus === 'error'}
                disabled={joinStatus === 'validating'}
              />
              <Button id="submit-join-pin-btn" type="submit" variant="success" icon={<Play />} loading={joinStatus === 'validating'}>
                {joinStatus === 'validating' ? 'Joining' : 'Join quiz'}
              </Button>
            </div>
            {joinError && <Alert variant="error">{joinError}</Alert>}
          </form>
        </Card>

        {!loading && !loadError && quizzes.length > 0 && (
          <section className="dash-kpis" aria-label="Library summary">
            {kpis.map((k) => (
              <Card key={k.label} className="dash-kpi">
                <span className="stat-label">{k.label}</span>
                <span className="stat-value">{k.value}</span>
              </Card>
            ))}
          </section>
        )}

        <section className="stack" aria-labelledby="library-title">
          <div className="dash-lib-head">
            <h2 id="library-title">Quiz library</h2>
            <div className="dash-tools">
              <div className="dash-filter" role="group" aria-label="Filter quizzes">
                <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
                <button type="button" aria-pressed={filter === 'mine'} onClick={() => setFilter('mine')}>Mine</button>
                <button type="button" aria-pressed={filter === 'shared'} onClick={() => setFilter('shared')}>Shared with me</button>
              </div>
            </div>
          </div>

          <div className="dash-search">
            <TextInput
              type="search"
              aria-label="Search quizzes"
              placeholder="Search by title or topic"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {(allTags.length > 0 || allCourses.length > 0) && (
            <div className="dash-bank-filters">
              <Select aria-label="Filter by course" value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)}>
                <option value="">All courses</option>
                {allCourses.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
              <Select aria-label="Filter by tag" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)}>
                <option value="">All tags</option>
                {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            </div>
          )}

          {loading && (
            <ul className="dash-grid" aria-busy="true" aria-label="Loading quizzes">
              {[0, 1, 2].map((i) => (
                <li key={i} className="dash-skel">
                  <Skeleton height={22} width="70%" />
                  <Skeleton height={16} width="45%" />
                  <Skeleton height={44} />
                </li>
              ))}
            </ul>
          )}

          {!loading && loadError && (
            <Alert variant="error" title="We couldn't load your quizzes">
              <p>{loadError}. Check your connection, then try again.</p>
              <Button size="sm" variant="secondary" icon={<RefreshCw />} onClick={() => fetchQuizzes()} style={{ marginTop: 8 }}>Retry</Button>
            </Alert>
          )}

          {!loading && !loadError && quizzes.length === 0 && (
            <Card>
              <EmptyState
                icon={BookOpen}
                title="Your library is empty"
                description="Create a quiz by hand, or describe a topic and let AI draft the questions. Then host it live with a PIN."
                actionText="Generate with AI"
                onAction={openGenerate}
              />
              <div className="cluster" style={{ justifyContent: 'center', paddingBottom: 20 }}>
                <Button variant="secondary" icon={<Plus />} onClick={() => openEditor(null)}>New quiz</Button>
              </div>
            </Card>
          )}

          {!loading && !loadError && quizzes.length > 0 && visible.length === 0 && (
            <Card>
              <EmptyState
                icon={Search}
                title="No quizzes match"
                description={filter === 'mine' ? 'You have not created any quizzes yet, or none match your search.' : 'Try a different word, or clear the search.'}
                actionText="Clear search and filter"
                onAction={() => { setSearch(''); setFilter('all'); setTagFilter(''); setCourseFilter(''); }}
              />
            </Card>
          )}

          {!loading && !loadError && visible.length > 0 && (
            <ul className="dash-grid">
              {visible.map((quiz) => {
                const manage = canManage(quiz);
                const busy = hostingId === quiz.id;
                return (
                  <li key={quiz.id}>
                    <Card className="quiz-card" as="article" data-testid={`quiz-card-${quiz.id}`} style={{ height: '100%' }}>
                      <div>
                        <h3>{quiz.title}</h3>
                        <div className="quiz-meta">
                          <span>{quiz.count ?? 0} {quiz.count === 1 ? 'question' : 'questions'}</span>
                          {quiz.topic && <Badge variant="neutral">{quiz.topic}</Badge>}
                          {quiz.course && <Badge variant="neutral">{quiz.course}</Badge>}
                          {quiz.shared_role && <Badge variant="brand">Shared with me</Badge>}
                        </div>
                        {(quiz.tags || []).length > 0 && (
                          <div className="quiz-tags">
                            {quiz.tags.map((t) => <Badge key={t} variant="neutral">{t}</Badge>)}
                          </div>
                        )}
                      </div>
                      <div className="quiz-actions">
                        <Button
                          id={`host-live-btn-${quiz.id}`}
                          className="btn-host"
                          variant="success"
                          icon={<Play />}
                          loading={busy}
                          disabled={hostingId !== null && !busy}
                          onClick={() => handleHostRoom(quiz)}
                        >
                          Host live
                        </Button>
                        {manage && (
                          <>
                            <Button variant="secondary" id={`assign-hw-btn-${quiz.id}`} onClick={() => setAssignTarget(quiz)}>Assign</Button>
                            <Button
                              id={`edit-quiz-btn-${quiz.id}`}
                              data-testid={`edit-quiz-btn-${quiz.id}`}
                              variant="secondary"
                              icon={<Pencil />}
                              onClick={() => openEditor(quiz.id)}
                              aria-label={`Edit ${quiz.title}`}
                            >
                              Edit
                            </Button>
                          </>
                        )}
                        {canDuplicate(quiz) && (
                          <Button
                            variant="ghost"
                            className="btn-icon"
                            icon={<Copy />}
                            loading={duplicatingId === quiz.id}
                            onClick={() => handleDuplicate(quiz)}
                            aria-label={`Duplicate ${quiz.title}`}
                            title="Duplicate"
                          />
                        )}
                        {isOwnerOrAdmin(quiz) && quiz.id && !String(quiz.id).startsWith('q_') && (
                          <Button
                            variant="ghost"
                            className="btn-icon"
                            icon={<Share2 />}
                            onClick={() => setShareTarget(quiz)}
                            aria-label={`Share ${quiz.title}`}
                            title="Share"
                          />
                        )}
                        {isOwnerOrAdmin(quiz) && (
                          <Button
                            variant="ghost"
                            className="btn-icon"
                            icon={<Trash2 />}
                            onClick={() => setDeleteTarget(quiz)}
                            aria-label={`Delete ${quiz.title}`}
                          />
                        )}
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <AssignDialog quiz={assignTarget} onClose={() => setAssignTarget(null)} />

      <Modal
        open={genOpen}
        onClose={closeGenerate}
        title="Generate a quiz with AI"
        dismissOnBackdrop={!generating}
        footer={(
          <>
            <Button variant="ghost" onClick={closeGenerate} disabled={generating}>Cancel</Button>
            <Button type="submit" form="generate-form" icon={<Sparkles />} loading={generating} disabled={!topic.trim() && !aiOpts.sourceText}>
              {generating ? 'Writing questions' : 'Generate quiz'}
            </Button>
          </>
        )}
      >
        <form id="generate-form" className="stack" onSubmit={handleGenerate}>
          {genError && <Alert variant="error" title="Quiz generation failed">{genError}</Alert>}
          <TextInput
            label="Topic or syllabus"
            placeholder="e.g. Operating systems: virtual memory and page tables"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            disabled={generating}
            required={!aiOpts.sourceText}
            autoFocus
          />
          <AiFromFilePanel value={aiOpts} onChange={setAiOpts} disabled={generating} />
          <Select label="Number of questions" value={numQuestions} onChange={(e) => setNumQuestions(e.target.value)} disabled={generating}>
            <option value="3">3 questions, quick round</option>
            <option value="5">5 questions, standard</option>
            <option value="10">10 questions, full quiz</option>
          </Select>
          <p className="dash-footnote">This can take up to half a minute. You can edit every question afterwards.</p>
        </form>
      </Modal>

      <Modal
        open={!!deleteTarget}
        onClose={() => { if (!deleting) setDeleteTarget(null); }}
        title="Delete this quiz?"
        dismissOnBackdrop={!deleting}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={deleting}>Keep quiz</Button>
            <Button variant="danger" icon={<Trash2 />} loading={deleting} onClick={confirmDelete}>Delete quiz</Button>
          </>
        )}
      >
        <p>"{deleteTarget?.title}" and its questions will be removed. This cannot be undone.</p>
      </Modal>

      <ShareDialog open={!!shareTarget} onClose={() => setShareTarget(null)} quiz={shareTarget} token={token} />

      <QuizEditor
        isOpen={editorOpen}
        quizId={editingQuizId}
        currentUser={currentUser}
        onClose={() => { setEditorOpen(false); setEditingQuizId(null); }}
        onQuizSaved={handleQuizSaved}
      />
    </AppShell>
  );
}

export default HostDashboard;
