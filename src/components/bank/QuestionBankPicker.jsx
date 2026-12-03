import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Modal, Button, TextInput, Select, Alert, Badge, Skeleton } from '../common/UIComponents.jsx';
import { QUESTION_TYPES, QUESTION_TYPE_LABELS } from '../../shared/questionTypes.js';
import '../../styles/globals.css';
import '../../styles/pages/bank.css';

/**
 * Pick questions from the caller's question bank (own quizzes plus quizzes shared
 * with them) and hand copies back through onInsert(questions[]).
 * Props: open, onClose, token, onInsert.
 */
export function QuestionBankPicker({ open, onClose, token, onInsert }) {
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const [course, setCourse] = useState('');
  const [type, setType] = useState('');
  const [items, setItems] = useState([]);
  const [facets, setFacets] = useState({ tags: [], courses: [] });
  const [selected, setSelected] = useState(() => new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);

  const search = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (tag) params.set('tag', tag);
      if (course) params.set('course', course);
      if (type) params.set('type', type);
      params.set('limit', '50');
      const res = await fetch(`/api/question-bank?${params}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const data = await res.json().catch(() => ({}));
      if (n !== seq.current) return;
      if (!res.ok || !data.success) throw new Error(data.code === 'MIGRATION_PENDING' ? 'The question bank needs a database update.' : (data.error || 'Could not load the question bank.'));
      setItems(data.questions || []);
      setFacets((f) => ({
        tags: Array.from(new Set([...(f.tags || []), ...(data.facets?.tags || [])])).sort(),
        courses: Array.from(new Set([...(f.courses || []), ...(data.facets?.courses || [])])).sort(),
      }));
    } catch (e) {
      if (n === seq.current) setError(e.message || 'Could not load the question bank.');
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [q, tag, course, type, token]);

  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(search, 250);
    return () => clearTimeout(t);
  }, [open, search]);

  useEffect(() => { if (open) setSelected(new Map()); }, [open]);

  const toggle = (item) => setSelected((prev) => {
    const next = new Map(prev);
    const key = `${item.quiz_id}:${item.id}`;
    if (next.has(key)) next.delete(key); else next.set(key, item);
    return next;
  });

  const insert = () => {
    const copies = Array.from(selected.values()).map((it) => ({
      question_text: it.question_text,
      options: [...(it.options || [])],
      correct_option: it.correct_option,
      correct_options: it.correct_options || null,
      accepted_answers: it.accepted_answers || null,
      question_type: it.question_type || 'mcq',
      difficulty_tier: it.difficulty_tier || 'medium',
      image_url: it.image_url || null,
      tags: [...(it.tags || [])],
    }));
    onInsert?.(copies);
    onClose?.();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add from question bank"
      size="lg"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={insert} disabled={selected.size === 0}>
            {selected.size ? `Add ${selected.size} ${selected.size === 1 ? 'question' : 'questions'}` : 'Add questions'}
          </Button>
        </>
      )}
    >
      <div className="stack">
        <TextInput type="search" aria-label="Search the question bank" placeholder="Search question text, quiz, course or tag" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="bank-filters">
          <Select label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">Any tag</option>
            {facets.tags.map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
          <Select label="Course" value={course} onChange={(e) => setCourse(e.target.value)}>
            <option value="">Any course</option>
            {facets.courses.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select label="Type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Any type</option>
            {QUESTION_TYPES.map((t) => <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>)}
          </Select>
        </div>

        {error && <Alert variant="error" title="Question bank unavailable">{error}</Alert>}
        <p className="small" role="status" aria-live="polite">
          {loading ? 'Searching' : `${items.length} ${items.length === 1 ? 'question' : 'questions'} found`}
          {selected.size ? `, ${selected.size} selected` : ''}
        </p>
        {loading && items.length === 0 && <Skeleton height={64} />}
        {!loading && !error && items.length === 0 && (
          <p className="field-hint"><Search size={16} aria-hidden="true" /> No questions match. Questions come from quizzes you own or that were shared with you.</p>
        )}
        <ul className="bank-list" aria-label="Matching questions">
          {items.map((it) => {
            const key = `${it.quiz_id}:${it.id}`;
            return (
              <li className="bank-item" key={key}>
                <label>
                  <input type="checkbox" checked={selected.has(key)} onChange={() => toggle(it)} />
                  <span style={{ minWidth: 0 }}>
                    <span className="bank-q">{it.question_text}</span>
                    <span className="bank-meta">
                      <span>{it.quiz_title}</span>
                      {it.course && <Badge variant="neutral">{it.course}</Badge>}
                      <Badge variant="neutral">{QUESTION_TYPE_LABELS[it.question_type] || 'Multiple choice'}</Badge>
                      {(it.tags || []).map((t) => <Badge key={t} variant="neutral">{t}</Badge>)}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}

export default QuestionBankPicker;
