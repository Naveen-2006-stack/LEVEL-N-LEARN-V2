import React, { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import authService from '../../services/authService.js';
import { Modal, Button, Alert, TextArea } from './UIComponents.jsx';
import '../../styles/pages/admin.css';

const MAX = 2000;

/** Modal for signed-in users to send feedback to the admins. */
export function FeedbackDialog({ open, onClose }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    if (open) { setMessage(''); setError(''); setSent(false); setBusy(false); }
  }, [open]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const text = message.trim();
    if (!text) { setError('Write a message before sending.'); return; }
    if (text.length > MAX) { setError(`Keep your message under ${MAX} characters.`); return; }
    setBusy(true);
    setError('');
    try {
      const token = authService.getCurrentUser()?.token;
      if (!token) throw new Error('Your session expired. Sign in again to send feedback.');
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: text }),
      });
      let json = null;
      try { json = await res.json(); } catch { /* non-JSON */ }
      if (res.status === 401) throw new Error('Your session expired. Sign in again to send feedback.');
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Could not send feedback. Try again.');
      if (mounted.current) setSent(true);
    } catch (err) {
      if (mounted.current) setError(err.message || 'Could not send feedback. Try again.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={busy ? undefined : onClose} title="Send feedback" className="feedback-dialog">
      {sent ? (
        <>
          <Alert variant="success" title="Thank you">Your feedback was sent to the admins.</Alert>
          <div className="modal-foot"><Button data-autofocus onClick={onClose}>Close</Button></div>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <TextArea
            label="Your message"
            hint="Tell us what is broken, confusing, or missing."
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={MAX}
            rows={6}
            required
            data-autofocus
            disabled={busy}
          />
          <p className="feedback-count" aria-live="polite">{message.length} / {MAX}</p>
          {error && <Alert variant="error">{error}</Alert>}
          <div className="modal-foot">
            <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" loading={busy} icon={<Send size={16} aria-hidden="true" />}>Send feedback</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export default FeedbackDialog;
