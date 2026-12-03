import React, { useCallback, useEffect, useState } from 'react';
import { UserPlus, Trash2 } from 'lucide-react';
import { Modal, Button, TextInput, Select, Alert, Skeleton, Badge, useToast } from '../common/UIComponents.jsx';
import '../../styles/globals.css';
import '../../styles/pages/bank.css';

const ROLE_LABEL = { cohost: 'Co-host', viewer: 'Viewer' };

/** Owner-facing sharing dialog. Props: open, onClose, quiz ({ id, title }), token. */
export function ShareDialog({ open, onClose, quiz, token }) {
  const toast = useToast();
  const [shares, setShares] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('cohost');
  const [busy, setBusy] = useState(false);

  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };

  const load = useCallback(async () => {
    if (!quiz?.id) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/quizzes/${quiz.id}/shares`, { headers });
      const data = await res.json().catch(() => ({}));
      if (data.code === 'MIGRATION_PENDING') { setPending(true); setShares([]); return; }
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not load sharing.');
      setPending(false);
      setShares(data.shares || []);
    } catch (e) {
      setError(e.message || 'Could not load sharing.');
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiz?.id, token]);

  useEffect(() => {
    if (open) { setEmail(''); setRole('cohost'); load(); }
  }, [open, load]);

  const add = async (e) => {
    e.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/quizzes/${quiz.id}/shares`, { method: 'POST', headers, body: JSON.stringify({ email: email.trim(), role }) });
      const data = await res.json().catch(() => ({}));
      if (data.code === 'MIGRATION_PENDING') { setPending(true); return; }
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not share the quiz.');
      toast.success(`Shared with ${data.share?.email || email.trim()}.`);
      setEmail('');
      await load();
    } catch (err) {
      setError(err.message || 'Could not share the quiz.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (s) => {
    try {
      const res = await fetch(`/api/quizzes/${quiz.id}/shares/${s.user_id}`, { method: 'DELETE', headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not remove access.');
      setShares((prev) => prev.filter((x) => x.user_id !== s.user_id));
      toast.success('Access removed.');
    } catch (err) {
      setError(err.message || 'Could not remove access.');
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Share "${quiz?.title || 'quiz'}"`} footer={<Button variant="ghost" onClick={onClose}>Done</Button>}>
      <div className="stack">
        {pending && <Alert variant="info" title="Sharing is not available yet">This feature needs a database update. Ask your administrator to apply it.</Alert>}
        {error && <Alert variant="error" title="Sharing problem">{error}</Alert>}
        {!pending && (
          <form className="share-form" onSubmit={add}>
            <TextInput label="Faculty email" type="email" placeholder="name@srmist.edu.in" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <Select label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="cohost">Co-host (edit and host)</option>
              <option value="viewer">Viewer (view and copy)</option>
            </Select>
            <Button type="submit" icon={<UserPlus />} loading={busy} disabled={!email.trim()}>Share</Button>
          </form>
        )}
        {loading && <Skeleton height={44} />}
        {!loading && !pending && (
          shares.length === 0
            ? <p className="field-hint">Only you can see this quiz so far.</p>
            : (
              <ul className="share-list" aria-label="People with access">
                {shares.map((s) => (
                  <li className="share-item" key={s.user_id}>
                    <span>{s.name ? `${s.name} (${s.email})` : s.email}</span>
                    <span className="cluster">
                      <Badge variant="neutral">{ROLE_LABEL[s.role] || s.role}</Badge>
                      <Button variant="ghost" size="sm" className="btn-icon" icon={<Trash2 />} aria-label={`Remove access for ${s.email}`} onClick={() => remove(s)} />
                    </span>
                  </li>
                ))}
              </ul>
            )
        )}
      </div>
    </Modal>
  );
}

export default ShareDialog;
