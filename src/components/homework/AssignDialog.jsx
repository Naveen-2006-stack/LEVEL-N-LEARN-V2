import React, { useEffect, useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { Alert, Button, Modal, Select, TextInput, useToast } from '../common/UIComponents.jsx';
import { hwFetch, friendlyError } from './hwApi.js';
import '../../styles/pages/homework.css';

/** "Assign as homework" dialog: options in, share link out. */
export default function AssignDialog({ quiz, onClose }) {
  const toast = useToast();
  const [dueAt, setDueAt] = useState('');
  const [shuffle, setShuffle] = useState(false);
  const [show, setShow] = useState('submit');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => { setDueAt(''); setShuffle(false); setShow('submit'); setError(''); setCreated(null); setCopied(false); }, [quiz?.id]);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await hwFetch('/api/assignments', {
      method: 'POST',
      body: {
        quizId: quiz.id,
        dueAt: dueAt ? new Date(dueAt).toISOString() : null,
        settings: { shuffle, showAnswersAfter: show },
      },
    });
    setBusy(false);
    if (!res.ok) { setError(friendlyError(res)); return; }
    setCreated(res.data);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created.url);
      setCopied(true);
      toast.success('Link copied.');
    } catch {
      toast.error('Could not copy. Select the link and copy it by hand.');
    }
  };

  return (
    <Modal
      open={!!quiz}
      onClose={onClose}
      title="Assign as homework"
      footer={created
        ? <Button onClick={onClose}>Done</Button>
        : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" form="assign-form" loading={busy}>Create link</Button>
          </>
        )}
    >
      {quiz && !created && (
        <form id="assign-form" className="hw-form" onSubmit={create}>
          <p className="hw-note">Students open the link, sign in and play on their own time. Results appear under Homework.</p>
          <TextInput label="Quiz" value={quiz.title} readOnly />
          <TextInput
            id="hw-due"
            type="datetime-local"
            label="Due date and time (optional)"
            hint="After this, nobody can start or continue."
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
          />
          <Select id="hw-show" label="Show correct answers" value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="submit">Right after each answer</option>
            <option value="due">After the due date</option>
            <option value="never">Never</option>
          </Select>
          <label className="hw-check">
            <input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />
            <span>Shuffle question order for each student</span>
          </label>
          {error && <Alert variant="error" title="Could not create the link">{error}</Alert>}
        </form>
      )}
      {created && (
        <div className="hw-form">
          <Alert variant="success" title="Homework link ready">Share this link with your students.</Alert>
          <div className="hw-link">
            <input readOnly value={created.url} aria-label="Homework link" onFocus={(e) => e.target.select()} />
            <Button variant="secondary" icon={copied ? <Check /> : <Copy />} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
          </div>
          <p className="hw-note">Code: <b>{created.code}</b></p>
        </div>
      )}
    </Modal>
  );
}
