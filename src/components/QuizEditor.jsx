import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, Trash2, ArrowUp, ArrowDown, Image as ImageIcon, Sparkles, Save,
  ChevronDown, ChevronUp, Circle, CircleCheck, TriangleAlert, Library,
} from 'lucide-react';
import {
  Modal, Button, Card, Field, TextInput, TextArea, Select, Alert, Skeleton, Spinner, useToast,
} from './common/UIComponents.jsx';
import QuestionTypeFields, { validateTypeFields, serializeTypeFields } from './editor/QuestionTypeFields.jsx';
import { prepareImage, uploadQuestionImage } from '../lib/imageUpload.js';
import RegenerateQuestionButton from './ai/RegenerateQuestionButton.jsx';
import '../styles/globals.css';
import '../styles/pages/editor.css';
import '../styles/pages/bank.css';
import TagInput from './bank/TagInput.jsx';
import QuestionBankPicker from './bank/QuestionBankPicker.jsx';

/**
 * QuizEditor - create or edit a quiz.
 * Props (unchanged): quizId, isOpen, onClose, onQuizSaved(savedQuiz), currentUser.
 * Desktop: question rail | editing canvas | settings. Phones: one column with
 * the question list as a horizontal scroller.
 */

const LETTERS = ['A', 'B', 'C', 'D'];
const POINTS = { easy: 10, medium: 15, hard: 25 };
// Limits mirror the server zod schemas in src/utils/validation.js.
const LIMITS = { title: 200, description: 2000, question: 1000, option: 500, imageUrl: 2048, aiNotes: 20000, aiTopic: 300, questions: 100 };

/** Turn raw server validation text ("Invalid request: body.questions.3.options.1 ...") into plain language. */
function friendlyError(message = '') {
  const m = String(message);
  if (!/^Invalid request:/i.test(m)) return m;
  const q = m.match(/questions\.(\d+)\./);
  const where = q ? `Question ${Number(q[1]) + 1}` : 'The quiz';
  if (/image_url/.test(m)) return `${where}: the image link is too long or invalid. Paste a short https:// link.`;
  if (/question_text/.test(m)) return `${where}: the question text is too long (max ${LIMITS.question} characters).`;
  if (/options/.test(m)) return `${where}: an answer option is too long (max ${LIMITS.option} characters) or there are too many options.`;
  if (/body\.title/.test(m)) return `The title is too long (max ${LIMITS.title} characters).`;
  if (/body\.description/.test(m)) return `The description is too long (max ${LIMITS.description} characters).`;
  if (/questions/.test(m)) return `A quiz can have at most ${LIMITS.questions} questions.`;
  if (/lessonNotes/.test(m)) return `The notes are too long (max ${LIMITS.aiNotes} characters).`;
  if (/topic/.test(m)) return `The topic is too long (max ${LIMITS.aiTopic} characters).`;
  return 'Some of the quiz details are not valid. Check the lengths and try again.';
}

let uidCounter = 0;
const uid = () => `q${Date.now().toString(36)}${(uidCounter += 1)}`;

const TIME_LIMIT_OPTIONS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
const DEFAULT_TIME_LIMIT = 20;
const validTimeLimit = (v) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isInteger(n) && n >= 5 && n <= 300 ? n : DEFAULT_TIME_LIMIT;
};

const blankQuestion = () => ({
  uid: uid(),
  question_text: '',
  options: ['', '', '', ''],
  correct_option: 0,
  difficulty_tier: 'medium',
  time_limit_seconds: DEFAULT_TIME_LIMIT,
  image_url: null,
  question_type: 'mcq',
  correct_options: null,
  accepted_answers: null,
  tags: [],
});

const normalizeQuestion = (q) => {
  const type = q.question_type || 'mcq';
  const opts = Array.isArray(q.options) ? q.options.map((o) => String(o ?? '')) : [];
  if (type === 'type_answer') opts.length = 0;
  while (type !== 'type_answer' && type !== 'true_false' && opts.length < 4) opts.push('');
  return {
    question_type: type,
    correct_options: Array.isArray(q.correct_options) ? q.correct_options : null,
    accepted_answers: type === 'type_answer' ? (q.accepted_answers?.length ? q.accepted_answers : opts) : null,
    uid: uid(),
    id: q.id,
    question_text: q.question_text || '',
    options: opts.slice(0, type === 'mcq' ? 4 : 8),
    correct_option: Number.isInteger(q.correct_option) && q.correct_option >= 0 && q.correct_option < (type === 'true_false' ? 2 : 4) ? q.correct_option : 0,
    difficulty_tier: q.difficulty_tier || 'medium',
    time_limit_seconds: validTimeLimit(q.time_limit_seconds),
    image_url: q.image_url || null,
    tags: Array.isArray(q.tags) ? q.tags : [],
  };
};

const snapshot = (title, description, questions, course = '', quizTags = []) => JSON.stringify({
  title,
  description,
  course,
  quizTags,
  questions: questions.map(({ question_text, options, correct_option, difficulty_tier, time_limit_seconds, image_url, question_type, correct_options, accepted_answers, tags }) => (
    { question_text, options, correct_option, difficulty_tier, time_limit_seconds, image_url, question_type, correct_options, accepted_answers, tags }
  )),
});

const filledCount = (q) => q.options.filter((o) => o.trim()).length;

function validate(title, questions) {
  const out = { title: '', questions: {}, list: [] };
  if (!title.trim()) {
    out.title = 'Give your quiz a title.';
    out.list.push({ qi: null, text: 'Quiz title is required.' });
  }
  questions.forEach((q, i) => {
    const e = {};
    if (!q.question_text.trim()) {
      e.text = 'Enter the question text.';
      out.list.push({ qi: i, text: `Question ${i + 1} needs question text.` });
    }
    if ((q.question_type || 'mcq') !== 'mcq') {
      const te = validateTypeFields(q);
      if (te) {
        e.options = te;
        out.list.push({ qi: i, text: `Question ${i + 1}: ${te}` });
      }
    } else if (filledCount(q) < 2) {
      e.options = 'Fill in at least two answer options.';
      out.list.push({ qi: i, text: `Question ${i + 1} needs at least two answer options.` });
    } else if (!q.options[q.correct_option]?.trim()) {
      e.correct = 'Mark one filled-in option as the correct answer.';
      out.list.push({ qi: i, text: `Question ${i + 1} needs one correct answer that has text.` });
    }
    if (q.image_url && !/^https?:\/\//i.test(q.image_url)) {
      e.image = 'This image was saved in an old format. Remove it and upload it again.';
      out.list.push({ qi: i, text: `Question ${i + 1} has an old-format image. Remove it and upload it again.` });
    }
    if (e.text || e.options || e.correct || e.image) out.questions[i] = e;
  });
  return out;
}

export function QuizEditor({ quizId, isOpen, onClose, onQuizSaved, currentUser }) {
  const toast = useToast();
  const token = currentUser?.token;

  const [activeId, setActiveId] = useState(quizId || null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [showErrors, setShowErrors] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [course, setCourse] = useState('');
  const [quizTags, setQuizTags] = useState([]);
  const [bankOpen, setBankOpen] = useState(false);
  const [questions, setQuestions] = useState([blankQuestion()]);
  const [current, setCurrent] = useState(0);
  const [baseline, setBaseline] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);

  const [urlOpen, setUrlOpen] = useState(false);
  const [tempImageUrl, setTempImageUrl] = useState('');
  const [imageError, setImageError] = useState('');
  const [uploadingUid, setUploadingUid] = useState(null);
  const fileInputRef = useRef(null);
  const radioRefs = useRef([]);
  const summaryRef = useRef(null);
  const loadSeq = useRef(0);

  // AI panel
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTopic, setAiTopic] = useState('');
  const [aiNotes, setAiNotes] = useState('');
  const [aiCount, setAiCount] = useState('5');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiConfirm, setAiConfirm] = useState(false);

  const authHeaders = useMemo(() => (token ? { Authorization: `Bearer ${token}` } : {}), [token]);

  const applyQuiz = useCallback((data) => {
    const qs = (data.questions || []).map(normalizeQuestion);
    if (qs.length === 0) qs.push(blankQuestion());
    const t = data.title || '';
    const d = data.description || '';
    setTitle(t);
    setDescription(d);
    setCourse(data.course || '');
    setQuizTags(Array.isArray(data.tags) ? data.tags : []);
    setQuestions(qs);
    setCurrent(0);
    setBaseline(snapshot(t, d, qs, data.course || '', Array.isArray(data.tags) ? data.tags : []));
  }, []);

  const loadQuiz = useCallback(async (id) => {
    const seq = ++loadSeq.current;
    setIsLoading(true);
    setLoadError('');
    try {
      const res = await fetch(`/api/quizzes/${id}`, { headers: authHeaders });
      const result = await res.json();
      if (!res.ok || !result.success || !result.data) throw new Error(result.error || 'The server could not return this quiz.');
      if (seq !== loadSeq.current) return null;
      applyQuiz(result.data);
      return result.data;
    } catch (err) {
      if (seq === loadSeq.current) setLoadError(err.message || 'Could not reach the server.');
      return null;
    } finally {
      if (seq === loadSeq.current) setIsLoading(false);
    }
  }, [token, authHeaders, applyQuiz]);

  // Reset or load when opened
  useEffect(() => {
    if (!isOpen) {
      loadSeq.current += 1;
      return;
    }
    setActiveId(quizId || null);
    setSaveError('');
    setShowErrors(false);
    setConfirmClose(false);
    setUrlOpen(false);
    setImageError('');
    setAiError('');
    setAiConfirm(false);
    setAiOpen(false);
    setLoadError('');
    if (quizId) {
      loadQuiz(quizId);
    } else {
      loadSeq.current += 1;
      const first = [blankQuestion()];
      setTitle('');
      setDescription('');
      setCourse('');
      setQuizTags([]);
      setQuestions(first);
      setCurrent(0);
      setIsLoading(false);
      setBaseline(snapshot('', '', first));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, quizId]);

  const dirty = useMemo(() => isOpen && baseline !== '' && snapshot(title, description, questions, course, quizTags) !== baseline,
    [isOpen, baseline, title, description, questions, course, quizTags]);

  // Warn on browser tab close while there are unsaved edits
  useEffect(() => {
    if (!isOpen || !dirty) return undefined;
    const handler = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isOpen, dirty]);

  const errors = useMemo(() => validate(title, questions), [title, questions]);
  const q = questions[Math.min(current, questions.length - 1)];
  const qi = Math.min(current, questions.length - 1);
  const qErr = (showErrors && errors.questions[qi]) || {};
  const totalPoints = questions.reduce((sum, x) => sum + (POINTS[x.difficulty_tier] || POINTS.medium), 0);

  /* ---------- Mutators ---------- */
  const patchQuestion = (index, patch) => setQuestions((prev) => prev.map((x, i) => (i === index ? { ...x, ...patch } : x)));

  const setOption = (index, optIdx, value) => setQuestions((prev) => prev.map((x, i) => {
    if (i !== index) return x;
    const options = [...x.options];
    options[optIdx] = value;
    return { ...x, options };
  }));

  const addQuestion = () => {
    if (questions.length >= LIMITS.questions) return;
    setQuestions((prev) => [...prev, blankQuestion()]);
    setCurrent(questions.length);
    setUrlOpen(false);
    setImageError('');
  };

  const deleteQuestion = (index) => {
    if (questions.length <= 1) return;
    setQuestions((prev) => prev.filter((_, i) => i !== index));
    setCurrent((c) => Math.max(0, index <= c ? c - 1 : c));
  };

  const moveQuestion = (index, dir) => {
    const target = index + dir;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setCurrent(target);
  };

  const selectQuestion = (i) => { setCurrent(i); setUrlOpen(false); setImageError(''); };

  const onRadioKey = (e, optIdx) => {
    let next = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (optIdx + 1) % 4;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (optIdx + 3) % 4;
    if (next === null) return;
    e.preventDefault();
    patchQuestion(qi, { correct_option: next });
    radioRefs.current[next]?.focus();
  };

  /* ---------- Images ---------- */
  const applyImageUrl = () => {
    const url = tempImageUrl.trim();
    if (!url) { setUrlOpen(false); return; }
    if (url.length > LIMITS.imageUrl) { setImageError(`That link is too long (max ${LIMITS.imageUrl} characters).`); return; }
    let parsed = null;
    try { parsed = new URL(url); } catch { /* invalid */ }
    if (!parsed || parsed.protocol !== 'https:') { setImageError('Paste a full image link starting with https://.'); return; }
    setImageError('');
    patchQuestion(qi, { image_url: url });
    setTempImageUrl('');
    setUrlOpen(false);
  };

  const handleImageFile = async (file, targetUid) => {
    if (!file) return;
    setImageError('');
    setUrlOpen(false);
    setUploadingUid(targetUid);
    try {
      const blob = await prepareImage(file);
      const url = await uploadQuestionImage(blob, token);
      setQuestions((prev) => prev.map((x) => (x.uid === targetUid ? { ...x, image_url: url } : x)));
      toast?.success?.('Image uploaded');
    } catch (err) {
      setImageError(err?.message || 'Upload failed. Try again.');
    } finally {
      setUploadingUid(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };
  const pickImage = () => fileInputRef.current?.click();

  /* ---------- Save ---------- */
  const handleSave = async (e) => {
    e?.preventDefault();
    if (isSaving || uploadingUid !== null) return;
    setSaveError('');
    if (errors.list.length) {
      setShowErrors(true);
      requestAnimationFrame(() => summaryRef.current?.scrollIntoView?.({ block: 'nearest' }));
      return;
    }
    setShowErrors(false);
    setIsSaving(true);
    try {
      const payload = {
        token,
        title: title.trim(),
        description: description.trim(),
        course: course.trim() || null,
        tags: quizTags,
        questions: questions.map((x) => {
          // Drop blank options and re-point the correct answer at the kept list.
          const kept = x.options.map((text, idx) => ({ text: text.trim(), idx })).filter((o) => o.text);
          return {
            question_text: x.question_text.trim(),
            options: kept.map((o) => o.text),
            correct_option: kept.findIndex((o) => o.idx === x.correct_option),
            difficulty_tier: x.difficulty_tier || 'medium',
            time_limit_seconds: Number(validTimeLimit(x.time_limit_seconds)),
            image_url: x.image_url || null,
            ...serializeTypeFields(x),
            tags: x.tags || [],
          };
        }),
      };
      const res = await fetch(activeId ? `/api/quizzes/${activeId}` : '/api/quizzes', {
        method: activeId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload),
      });
      const result = await res.json();
      if (!res.ok || !result.success) throw new Error(result.error || 'The server did not accept the quiz.');
      toast.success(activeId ? 'Quiz updated successfully!' : 'Quiz created successfully!');
      setBaseline(snapshot(title, description, questions, course, quizTags));
      onQuizSaved?.(result.data);
      onClose?.();
    } catch (err) {
      setSaveError(`${friendlyError(err.message) || 'Could not reach the server.'} Your changes are still here. Check your connection and try saving again.`);
    } finally {
      setIsSaving(false);
    }
  };

  /* ---------- Closing with unsaved changes ---------- */
  const requestClose = () => {
    if (isSaving) return;
    if (dirty) { setConfirmClose(true); return; }
    onClose?.();
  };

  /* ---------- AI generation ---------- */
  const runGenerate = async () => {
    setAiError('');
    setAiConfirm(false);
    setAiBusy(true);
    try {
      const res = await fetch('/api/quizzes/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          token,
          topic: aiTopic.trim(),
          ...(aiNotes.trim() ? { lessonNotes: aiNotes.trim() } : {}),
          numQuestions: parseInt(aiCount, 10),
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success || !result.data?.quiz?.id) {
        throw new Error(result.error || 'The AI service did not return a quiz.');
      }
      const newId = result.data.quiz.id;
      // Open the generated quiz so every question can be edited before saving.
      const loaded = await loadQuiz(newId);
      if (!loaded) throw new Error('The quiz was generated but could not be opened. Find it in your quiz bank.');
      setActiveId(newId);
      setAiOpen(false);
      setAiTopic('');
      setAiNotes('');
      onQuizSaved?.(result.data.quiz);
      toast.success(`Generated ${result.data.questionCount ?? loaded.questions?.length ?? ''} questions. Review them, then save.`);
    } catch (err) {
      setAiError(`${friendlyError(err.message) || 'Could not reach the server.'} If every AI provider is down, try again in a minute or write the questions yourself.`);
    } finally {
      setAiBusy(false);
    }
  };

  const handleGenerate = (e) => {
    e.preventDefault();
    if (aiBusy || !aiTopic.trim()) return;
    if (dirty && !aiConfirm) { setAiConfirm(true); return; }
    runGenerate();
  };

  /* ---------- Render ---------- */
  const footer = confirmClose ? (
    <div className="qe-confirm" role="alertdialog" aria-label="Unsaved changes">
      <p>You have unsaved changes. Close without saving?</p>
      <Button variant="secondary" onClick={() => setConfirmClose(false)} data-autofocus>Keep editing</Button>
      <Button variant="danger" onClick={() => { setConfirmClose(false); onClose?.(); }}>Discard changes</Button>
    </div>
  ) : (
    <>
      {dirty && <span className="qe-foot-note" role="status">Unsaved changes</span>}
      <Button variant="secondary" onClick={requestClose} disabled={isSaving}>Cancel</Button>
      <Button
        id="quiz-editor-save-btn"
        variant="primary"
        icon={<Save size={18} aria-hidden="true" />}
        loading={isSaving}
        disabled={isLoading || !!loadError || uploadingUid !== null}
        onClick={handleSave}
      >
        {isSaving ? 'Saving' : 'Save quiz'}
      </Button>
    </>
  );

  return (
    <Modal
      open={isOpen}
      onClose={requestClose}
      title={quizId ? 'Edit Quiz' : 'Create Manual Quiz'}
      size="lg"
      className="qe-modal"
      dismissOnBackdrop={false}
      footer={footer}
    >
      {isLoading && !aiBusy ? (
        <div className="qe-loading" role="status" aria-label="Loading quiz">
          <Skeleton height={56} />
          <Skeleton height={120} />
          <Skeleton height={220} />
        </div>
      ) : loadError ? (
        <Alert variant="error" title="Could not load this quiz">
          {loadError}
          <div style={{ marginTop: 10 }}>
            <Button variant="secondary" size="sm" onClick={() => loadQuiz(activeId || quizId)}>Try again</Button>
          </div>
        </Alert>
      ) : (
        <form className="qe-layout" onSubmit={handleSave} noValidate>
          {/* Question rail */}
          <nav className="qe-rail" aria-label="Questions">
            <div className="qe-rail-head">
              <h3>Questions ({questions.length})</h3>
              <Button id="add-question-btn" size="sm" variant="secondary" icon={<Plus size={16} aria-hidden="true" />} onClick={addQuestion} disabled={questions.length >= LIMITS.questions}>
                Add question
              </Button>
              {questions.length >= LIMITS.questions && <p className="field-hint">Maximum of {LIMITS.questions} questions reached.</p>}
            </div>
            <ul className="qe-rail-list">
              {questions.map((item, i) => {
                const bad = showErrors && errors.questions[i];
                const label = item.question_text.trim() || 'Untitled question';
                return (
                  <li key={item.uid} style={{ display: 'contents' }}>
                    <button
                      type="button"
                      className={`qe-chip${bad ? ' has-error' : ''}`}
                      aria-current={i === qi ? 'true' : undefined}
                      aria-label={`Question ${i + 1}: ${label}${bad ? ', needs attention' : ''}`}
                      onClick={() => selectQuestion(i)}
                    >
                      <span className="qe-chip-n" aria-hidden="true">{i + 1}</span>
                      <span className="qe-chip-t" aria-hidden="true">{label}</span>
                      {bad && <span className="qe-chip-flag" aria-hidden="true"><TriangleAlert size={16} /></span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Canvas */}
          <div className="qe-canvas">
            {showErrors && errors.list.length > 0 && (
              <div ref={summaryRef} className="qe-summary">
                <Alert variant="error" title={`Fix ${errors.list.length} ${errors.list.length === 1 ? 'problem' : 'problems'} before saving`}>
                  <ul>
                    {errors.list.map((item, i) => (
                      <li key={i}>
                        {item.qi === null
                          ? <button type="button" onClick={() => document.getElementById('quiz-editor-title-input')?.focus()}>{item.text}</button>
                          : <button type="button" onClick={() => selectQuestion(item.qi)}>{item.text}</button>}
                      </li>
                    ))}
                  </ul>
                </Alert>
              </div>
            )}
            {saveError && <Alert variant="error" title="Could not save">{saveError}</Alert>}

            {/* AI generation */}
            <Card variant="sheet" className="qe-ai">
              <button
                type="button"
                className="qe-ai-toggle"
                aria-expanded={aiOpen}
                aria-controls="qe-ai-panel"
                onClick={() => setAiOpen((o) => !o)}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Sparkles size={20} aria-hidden="true" />
                  <span><strong>Generate questions with AI</strong><br /><span className="small">Give a topic or paste notes and review the draft.</span></span>
                </span>
                {aiOpen ? <ChevronUp size={20} aria-hidden="true" /> : <ChevronDown size={20} aria-hidden="true" />}
              </button>
              {aiOpen && (
                <div id="qe-ai-panel" className="qe-ai">
                  <div className="qe-ai-grid">
                    <TextInput
                      label="Topic"
                      placeholder="e.g. Virtual memory and paging"
                      value={aiTopic}
                      maxLength={LIMITS.aiTopic}
                      onChange={(e) => setAiTopic(e.target.value)}
                      disabled={aiBusy}
                    />
                    <Select label="Number of questions" value={aiCount} onChange={(e) => setAiCount(e.target.value)} disabled={aiBusy}>
                      {['3', '5', '8', '10', '15'].map((n) => <option key={n} value={n}>{n}</option>)}
                    </Select>
                    <div className="span-2">
                      <TextArea
                        label="Notes (optional)"
                        hint="Paste lecture notes or source text for questions that match your material."
                        value={aiNotes}
                        maxLength={LIMITS.aiNotes}
                        onChange={(e) => setAiNotes(e.target.value)}
                        disabled={aiBusy}
                        rows={4}
                      />
                    </div>
                  </div>
                  {aiError && <Alert variant="error" title="Could not generate questions">{aiError}</Alert>}
                  {aiConfirm && (
                    <Alert variant="warning" title="Replace the quiz you are editing?">
                      Generating opens a new quiz here and your unsaved changes will be lost.
                    </Alert>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <Button
                      type="button"
                      variant="highlight"
                      icon={<Sparkles size={18} aria-hidden="true" />}
                      loading={aiBusy}
                      disabled={!aiTopic.trim()}
                      onClick={handleGenerate}
                    >
                      {aiConfirm ? 'Replace and generate' : 'Generate'}
                    </Button>
                    {aiConfirm && <Button type="button" variant="ghost" onClick={() => setAiConfirm(false)}>Cancel</Button>}
                    {aiBusy && (
                      <span className="qe-progress" role="status">
                        <Spinner label="Generating" /> Writing your questions. This can take up to a minute.
                      </span>
                    )}
                  </div>
                </div>
              )}
            </Card>

            {/* Quiz details */}
            <Card className="qe-block">
              <TextInput
                id="quiz-editor-title-input"
                label="Quiz title"
                required
                placeholder="e.g. Operating Systems: Virtual Memory"
                value={title}
                maxLength={LIMITS.title}
                onChange={(e) => setTitle(e.target.value)}
                error={showErrors ? errors.title : ''}
                type="text"
              />
              <TextArea
                id="quiz-editor-desc-input"
                label="Description"
                placeholder="Brief context about this quiz"
                rows={2}
                value={description}
                maxLength={LIMITS.description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <div className="editor-meta-row">
                <TextInput
                  label="Course"
                  placeholder="e.g. CS101"
                  value={course}
                  maxLength={100}
                  onChange={(e) => setCourse(e.target.value)}
                  type="text"
                />
                <TagInput label="Quiz tags" value={quizTags} onChange={setQuizTags} placeholder="e.g. unit-3" />
              </div>
              <div>
                <Button variant="secondary" size="sm" icon={<Library />} onClick={() => setBankOpen(true)}>Add from question bank</Button>
              </div>
            </Card>

            {/* Current question */}
            <Card className="qe-block" data-testid={`question-item-${qi}`}>
              <div className="qe-qhead">
                <h3>Question {qi + 1}</h3>
                <div className="qe-tools">
                  <RegenerateQuestionButton quizId={activeId} token={token} title={title} question={q} allQuestions={questions} onReplace={(fields) => patchQuestion(qi, fields)} />
                  <Button variant="secondary" size="sm" className="btn-icon" aria-label="Move question up" title="Move up"
                    disabled={qi === 0} onClick={() => moveQuestion(qi, -1)} icon={<ArrowUp size={18} aria-hidden="true" />} />
                  <Button variant="secondary" size="sm" className="btn-icon" aria-label="Move question down" title="Move down"
                    disabled={qi === questions.length - 1} onClick={() => moveQuestion(qi, 1)} icon={<ArrowDown size={18} aria-hidden="true" />} />
                  <Button variant="danger" size="sm" className="btn-icon" aria-label="Delete question" title="Delete question"
                    disabled={questions.length <= 1 || uploadingUid === q.uid} onClick={() => deleteQuestion(qi)} icon={<Trash2 size={18} aria-hidden="true" />} />
                </div>
              </div>

              <TextInput
                label="Question"
                type="text"
                required
                placeholder={`Enter statement for Question ${qi + 1}...`}
                value={q.question_text}
                maxLength={LIMITS.question}
                onChange={(e) => patchQuestion(qi, { question_text: e.target.value })}
                error={qErr.text}
              />

              <QuestionTypeFields q={q} qi={qi} onPatch={(patch) => patchQuestion(qi, patch)} error={qErr.options} />

              {/* Image */}
              <div
                className="qe-image"
                aria-busy={uploadingUid === q.uid}
                onDragOver={(e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); }}
                onDrop={(e) => {
                  const file = e.dataTransfer?.files?.[0];
                  if (!file) return;
                  e.preventDefault();
                  if (uploadingUid === null) handleImageFile(file, q.uid);
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  hidden
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={(e) => handleImageFile(e.target.files?.[0], q.uid)}
                />
                {q.image_url ? (
                  <>
                    <div className="qe-image-row">
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                        <ImageIcon size={18} aria-hidden="true" /> Attached Image
                      </span>
                      <div className="qe-actions">
                        <Button variant="secondary" size="sm" onClick={pickImage} disabled={uploadingUid !== null}>
                          {uploadingUid === q.uid ? 'Uploading…' : 'Replace'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => { patchQuestion(qi, { image_url: null }); setImageError(''); }} disabled={uploadingUid !== null}>Remove image</Button>
                      </div>
                    </div>
                    <img src={q.image_url} alt={`Attached to question ${qi + 1}`} />
                  </>
                ) : urlOpen ? (
                  <div className="qe-url">
                    <input
                      className="input"
                      type="url"
                      maxLength={LIMITS.imageUrl}
                      aria-label="Image address"
                      placeholder="Paste image URL (https://...)"
                      value={tempImageUrl}
                      onChange={(e) => setTempImageUrl(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyImageUrl(); } }}
                    />
                    <Button variant="primary" size="sm" onClick={applyImageUrl}>Apply</Button>
                    <Button variant="ghost" size="sm" onClick={() => { setUrlOpen(false); setTempImageUrl(''); setImageError(''); }}>Cancel</Button>
                  </div>
                ) : (
                  <div className="qe-image-row">
                    <span className="small" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <ImageIcon size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
                      {uploadingUid === q.uid ? 'Uploading image…' : 'No image attached. Upload one (PNG, JPEG, WebP or GIF) or paste a link.'}
                    </span>
                    <div className="qe-actions">
                      <Button variant="primary" size="sm" onClick={pickImage} disabled={uploadingUid !== null}>
                        {uploadingUid === q.uid ? 'Uploading…' : 'Upload image'}
                      </Button>
                      <Button variant="secondary" size="sm" disabled={uploadingUid !== null} onClick={() => { setUrlOpen(true); setTempImageUrl(''); setImageError(''); }}>Paste URL</Button>
                    </div>
                  </div>
                )}
                {imageError && <p className="field-error" role="alert">{imageError}</p>}
                {showErrors && qErr.image && !imageError && <p className="field-error" role="alert">{qErr.image}</p>}
              </div>

              <TagInput
                label="Question tags"
                value={q.tags || []}
                onChange={(tags) => patchQuestion(qi, { tags })}
                placeholder="e.g. paging"
              />

              {/* Answer options */}
              {(q.question_type || 'mcq') === 'mcq' && (
              <fieldset className="qe-opts">
                <legend>Answer options</legend>
                <div role="radiogroup" aria-label={`Correct answer for question ${qi + 1}`} className="qe-opts">
                  {LETTERS.map((letter, optIdx) => {
                    const checked = q.correct_option === optIdx;
                    const lower = letter.toLowerCase();
                    return (
                      <div className="qe-opt" key={letter}>
                        <span className={`qe-bubble opt-${lower}`} aria-hidden="true">{letter}</span>
                        <input
                          className="input"
                          type="text"
                          aria-label={`Option ${letter}`}
                          placeholder={`Option ${letter}`}
                          value={q.options[optIdx]}
                          maxLength={LIMITS.option}
                          onChange={(e) => setOption(qi, optIdx, e.target.value)}
                          aria-invalid={qErr.options && !q.options[optIdx].trim() ? true : undefined}
                        />
                        <button
                          type="button"
                          role="radio"
                          ref={(el) => { radioRefs.current[optIdx] = el; }}
                          className="qe-radio"
                          aria-checked={checked}
                          aria-label={`Mark option ${letter} as correct`}
                          title="Mark as correct answer"
                          tabIndex={checked ? 0 : -1}
                          onClick={() => patchQuestion(qi, { correct_option: optIdx })}
                          onKeyDown={(ev) => onRadioKey(ev, optIdx)}
                        >
                          {checked ? <CircleCheck aria-hidden="true" /> : <Circle aria-hidden="true" />}
                          <span className="qe-radio-t">{checked ? 'Correct' : 'Mark correct'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
                {(qErr.options || qErr.correct) && (
                  <p className="field-error" role="alert">
                    <TriangleAlert size={16} aria-hidden="true" style={{ flex: 'none', marginTop: 2 }} />
                    {qErr.options || qErr.correct}
                  </p>
                )}
                <p className="field-hint">Leave an option blank to use fewer than four. Exactly one option is the correct answer.</p>
              </fieldset>
              )}
            </Card>
          </div>

          {/* Settings */}
          <aside className="qe-side" aria-label="Question settings">
            <Card>
              <h3>Points</h3>
              <Select
                label="Difficulty"
                hint="Harder questions earn more points."
                value={q.difficulty_tier}
                onChange={(e) => patchQuestion(qi, { difficulty_tier: e.target.value })}
              >
                <option value="easy">Easy (10 pts)</option>
                <option value="medium">Medium (15 pts)</option>
                <option value="hard">Hard (25 pts)</option>
              </Select>
              <Select
                label="Time limit"
                hint="Seconds players get to answer."
                value={String(validTimeLimit(q.time_limit_seconds))}
                onChange={(e) => patchQuestion(qi, { time_limit_seconds: Number(e.target.value) })}
              >
                {(TIME_LIMIT_OPTIONS.includes(validTimeLimit(q.time_limit_seconds))
                  ? TIME_LIMIT_OPTIONS
                  : [...TIME_LIMIT_OPTIONS, validTimeLimit(q.time_limit_seconds)].sort((a, b) => a - b)
                ).map((n) => <option key={n} value={n}>{n} s</option>)}
              </Select>
            </Card>
            <Card>
              <h3>Quiz summary</h3>
              <dl className="qe-stats">
                <dt>Questions</dt><dd className="num">{questions.length}</dd>
                <dt>Total points</dt><dd className="num">{totalPoints}</dd>
                <dt>With images</dt><dd className="num">{questions.filter((x) => x.image_url).length}</dd>
              </dl>
            </Card>
          </aside>
        </form>
      )}
      <QuestionBankPicker
        open={bankOpen}
        onClose={() => setBankOpen(false)}
        token={token}
        onInsert={(picked) => {
          const added = picked.map(normalizeQuestion);
          if (!added.length) return;
          setQuestions((prev) => {
            const onlyBlank = prev.length === 1 && !prev[0].question_text.trim() && !prev[0].options.some((o) => o.trim());
            return [...(onlyBlank ? [] : prev), ...added].slice(0, LIMITS.questions);
          });
          toast.success(`Added ${added.length} ${added.length === 1 ? 'question' : 'questions'} from the bank.`);
        }}
      />
    </Modal>
  );
}

export default QuizEditor;
