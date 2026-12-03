import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Inbox, ArrowLeft, RefreshCw, ShieldCheck, FileQuestion, Radio, Search } from 'lucide-react';
import AppShell from './common/AppShell.jsx';
import { Button, Card, Badge, StatCard, Alert, EmptyState, Skeleton, Modal, TextInput } from './common/UIComponents.jsx';
import authService from '../services/authService.js';
import '../styles/globals.css';
import '../styles/pages/admin.css';

const PAGE_SIZE = 25;
const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'read', label: 'Read' },
  { id: 'resolved', label: 'Resolved' },
];
const STATUS_TONE = { unread: 'warning', read: 'neutral', resolved: 'success' };
const EXPIRED = 'Your session expired. Sign in again to continue.';

const fmtDateTime = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};
const fmtDate = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
};

/**
 * SuperAdminConsole - overview stats, feedback triage and account/role management.
 * Access is gated client-side by RequireAdmin and enforced by the server.
 */
export function SuperAdminConsole() {
  const navigate = useNavigate();
  const currentUser = authService.getCurrentUser();
  const [activeTab, setActiveTab] = useState('inbox');

  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);

  const [filter, setFilter] = useState('all');
  const [feedback, setFeedback] = useState([]);
  const [feedbackLoading, setFeedbackLoading] = useState(true);
  const [busyFeedback, setBusyFeedback] = useState(null);

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [usersLoading, setUsersLoading] = useState(true);

  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [roleTarget, setRoleTarget] = useState(null);
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState('');

  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  /** Authenticated admin API call. Throws Error with a user-facing message. */
  const api = useCallback(async (path, options = {}) => {
    const token = authService.getCurrentUser()?.token;
    if (!token) throw new Error(EXPIRED);
    let res;
    try {
      res = await fetch(`/api/admin${path}`, {
        ...options,
        headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${token}` },
      });
    } catch {
      throw new Error('Could not reach the server. Check your connection and try again.');
    }
    if (res.status === 401) throw new Error(EXPIRED);
    if (res.status === 403) { navigate('/dashboard', { replace: true }); throw new Error('Admin access is required.'); }
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok || !json?.success) throw new Error(json?.error || `Request failed (${res.status}).`);
    return json.data;
  }, [navigate]);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const data = await api('/overview');
      if (mounted.current) setOverview(data);
    } catch (e) { if (mounted.current) setError(e.message); }
    finally { if (mounted.current) setOverviewLoading(false); }
  }, [api]);

  const feedSeq = useRef(0);
  const loadFeedback = useCallback(async () => {
    const seq = ++feedSeq.current;
    setFeedbackLoading(true);
    try {
      const data = await api(`/feedback${filter === 'all' ? '' : `?status=${filter}`}`);
      if (mounted.current && seq === feedSeq.current) setFeedback(Array.isArray(data) ? data : []);
    } catch (e) { if (mounted.current && seq === feedSeq.current) setError(e.message); }
    finally { if (mounted.current && seq === feedSeq.current) setFeedbackLoading(false); }
  }, [api, filter]);

  const userSeq = useRef(0);
  const loadUsers = useCallback(async () => {
    const seq = ++userSeq.current;
    setUsersLoading(true);
    try {
      const qs = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (search) qs.set('search', search);
      const data = await api(`/users?${qs}`);
      if (mounted.current && seq === userSeq.current) { setUsers(data?.users || []); setTotal(data?.total || 0); }
    } catch (e) { if (mounted.current && seq === userSeq.current) setError(e.message); }
    finally { if (mounted.current && seq === userSeq.current) setUsersLoading(false); }
  }, [api, search, offset]);

  useEffect(() => { loadOverview(); }, [loadOverview]);
  useEffect(() => { loadFeedback(); }, [loadFeedback]);
  useEffect(() => { loadUsers(); }, [loadUsers]);

  // Debounce the account search and reset to the first page.
  useEffect(() => {
    const t = setTimeout(() => {
      const next = searchInput.trim();
      if (next !== search) { setSearch(next); setOffset(0); }
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput, search]);

  useEffect(() => {
    if (!status) return undefined;
    const t = setTimeout(() => setStatus(''), 4000);
    return () => clearTimeout(t);
  }, [status]);

  const refreshAll = () => { setError(''); loadOverview(); loadFeedback(); loadUsers(); };

  const setFeedbackStatus = async (item, next) => {
    setBusyFeedback(item.id);
    setError('');
    try {
      const row = await api(`/feedback/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
      if (!mounted.current) return;
      const updated = { ...item, ...(row || {}), status: row?.status || next };
      setFeedback((list) => (filter !== 'all' && updated.status !== filter
        ? list.filter((f) => f.id !== item.id)
        : list.map((f) => (f.id === item.id ? updated : f))));
      setStatus(`Feedback marked ${next === 'unread' ? 'unread (reopened)' : next}.`);
      loadOverview();
    } catch (e) { if (mounted.current) setError(e.message); }
    finally { if (mounted.current) setBusyFeedback(null); }
  };

  const confirmRole = async () => {
    if (!roleTarget) return;
    const nextRole = roleTarget.role === 'super_admin' ? 'user' : 'super_admin';
    setRoleBusy(true);
    setRoleError('');
    try {
      await api(`/users/${roleTarget.id}/role`, { method: 'PATCH', body: JSON.stringify({ role: nextRole }) });
      if (!mounted.current) return;
      setStatus(`${roleTarget.email || roleTarget.username} is now ${nextRole === 'super_admin' ? 'an admin' : 'a regular user'}.`);
      setRoleTarget(null);
      loadUsers();
      loadOverview();
    } catch (e) { if (mounted.current) setRoleError(e.message); }
    finally { if (mounted.current) setRoleBusy(false); }
  };

  const stat = (v) => (overview ? v : '–');
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + users.length, total);
  const targetName = roleTarget ? (roleTarget.email || roleTarget.username) : '';
  const promoting = roleTarget && roleTarget.role !== 'super_admin';

  return (
    <AppShell>
      <div className="page-container admin-page">
        <div className="admin-head">
          <div className="admin-title">
            <Button variant="secondary" className="btn-icon" onClick={() => navigate('/dashboard')} aria-label="Back to dashboard" icon={<ArrowLeft size={20} aria-hidden="true" />} />
            <h1>Admin console</h1>
          </div>
          <Button variant="secondary" size="sm" onClick={refreshAll} loading={overviewLoading || feedbackLoading || usersLoading} icon={<RefreshCw size={16} aria-hidden="true" />}>Refresh</Button>
        </div>

        <div aria-live="polite">
          {status && <Alert variant="success">{status}</Alert>}
        </div>

        {error && (
          <Alert variant="error" title="Something went wrong">{error}</Alert>
        )}

        {overviewLoading && !overview ? (
          <div className="admin-stats" role="status" aria-label="Loading overview">
            {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={96} radius="16px" />)}
          </div>
        ) : (
          <div className="admin-stats">
            <StatCard label="Accounts" value={stat(overview?.users?.total)} subtext="Registered users" icon={Users} color="cyan" />
            <StatCard label="Admins" value={stat(overview?.users?.admins)} subtext="Super admin accounts" icon={ShieldCheck} color="purple" />
            <StatCard label="Quizzes" value={stat(overview?.quizzes)} subtext="Created by hosts" icon={FileQuestion} color="green" />
            <StatCard label="Live sessions" value={stat(overview?.sessions?.active)} subtext={overview ? `${overview.sessions?.total ?? 0} sessions in total` : undefined} icon={Radio} color="red" />
            <StatCard label="Unread feedback" value={stat(overview?.feedback?.unread)} subtext={overview ? `${overview.feedback?.total ?? 0} messages in total` : undefined} icon={Inbox} color="amber" />
          </div>
        )}

        <div className="tabs admin-tabs" role="tablist" aria-label="Admin sections">
          <button type="button" role="tab" id="tab-inbox" aria-controls="panel-inbox" aria-selected={activeTab === 'inbox'} className="tab" onClick={() => setActiveTab('inbox')}>Feedback</button>
          <button type="button" role="tab" id="tab-users" aria-controls="panel-users" aria-selected={activeTab === 'users'} className="tab" onClick={() => setActiveTab('users')}>Accounts</button>
        </div>

        {activeTab === 'inbox' && (
          <section className="admin-section" id="panel-inbox" role="tabpanel" aria-labelledby="tab-inbox">
            <div className="admin-toolbar">
              <h2>Feedback inbox</h2>
              <div className="cluster admin-filters" role="group" aria-label="Filter feedback by status">
                {FILTERS.map((f) => (
                  <Button key={f.id} size="sm" variant={filter === f.id ? 'primary' : 'secondary'} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</Button>
                ))}
              </div>
            </div>
            {feedbackLoading ? (
              <div role="status" aria-label="Loading feedback" className="admin-list">
                <Skeleton height={120} radius="16px" /><Skeleton height={120} radius="16px" />
              </div>
            ) : feedback.length === 0 ? (
              <Card><EmptyState icon={Inbox} title={filter === 'all' ? 'No feedback yet' : `No ${filter} feedback`} description="Messages sent from the Send feedback menu will appear here." /></Card>
            ) : (
              <ul className="admin-list">
                {feedback.map((item) => (
                  <li key={item.id}>
                    <Card className="feedback-item">
                      <div className="feedback-meta">
                        <span className="who">{item.user_email || 'Unknown sender'}</span>
                        <Badge variant={STATUS_TONE[item.status] || 'neutral'}>{item.status}</Badge>
                        <time className="when" dateTime={item.created_at}>{fmtDateTime(item.created_at)}</time>
                      </div>
                      <p className="feedback-msg">{item.message}</p>
                      <div className="cluster feedback-actions">
                        {item.status === 'unread' && (
                          <Button size="sm" variant="secondary" loading={busyFeedback === item.id} onClick={() => setFeedbackStatus(item, 'read')}>Mark read</Button>
                        )}
                        {item.status !== 'resolved' && (
                          <Button size="sm" variant="success" loading={busyFeedback === item.id} onClick={() => setFeedbackStatus(item, 'resolved')}>Resolve</Button>
                        )}
                        {item.status === 'resolved' && (
                          <Button size="sm" variant="secondary" loading={busyFeedback === item.id} onClick={() => setFeedbackStatus(item, 'unread')}>Reopen</Button>
                        )}
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {activeTab === 'users' && (
          <section className="admin-section" id="panel-users" role="tabpanel" aria-labelledby="tab-users">
            <div className="admin-toolbar">
              <h2>Accounts</h2>
              <div className="admin-search">
                <TextInput
                  type="search"
                  aria-label="Search accounts by name, username or email"
                  placeholder="Search accounts"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  autoComplete="off"
                />
                <Search size={18} aria-hidden="true" className="admin-search-icon" />
              </div>
            </div>
            {usersLoading ? (
              <div role="status" aria-label="Loading accounts"><Skeleton height={220} radius="16px" /></div>
            ) : users.length === 0 ? (
              <Card><EmptyState icon={Users} title={search ? 'No matching accounts' : 'No accounts'} description={search ? 'Try a different name or email.' : 'Registered accounts will appear here.'} /></Card>
            ) : (
              <div className="table-wrap">
                <table className="table admin-table">
                  <caption className="sr-only">Accounts, {from} to {to} of {total}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Account</th>
                      <th scope="col">Role</th>
                      <th scope="col">Password set</th>
                      <th scope="col">Joined</th>
                      <th scope="col"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => {
                      const isSelf = !!currentUser && (u.id === currentUser.id || (u.email && u.email === currentUser.email));
                      const isAdmin = u.role === 'super_admin';
                      return (
                        <tr key={u.id}>
                          <td className="who">
                            {u.full_name || u.username || 'Unnamed'}
                            <div className="sub">{u.email || 'No email'}</div>
                          </td>
                          <td data-label="Role"><Badge variant={isAdmin ? 'purple' : 'neutral'}>{isAdmin ? 'Admin' : 'User'}</Badge></td>
                          <td data-label="Password set">{u.has_password ? 'Yes' : 'No'}</td>
                          <td className="when" data-label="Joined">{fmtDate(u.created_at)}</td>
                          <td className="act">
                            {isSelf ? <span className="admin-note">You</span> : (
                              <Button size="sm" variant={isAdmin ? 'secondary' : 'primary'} onClick={() => { setRoleError(''); setRoleTarget(u); }}>
                                {isAdmin ? 'Remove admin' : 'Make admin'}
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {total > 0 && (
              <nav className="admin-pager" aria-label="Accounts pagination">
                <span className="admin-note" aria-live="polite">{from}–{to} of {total}</span>
                <div className="cluster">
                  <Button size="sm" variant="secondary" disabled={offset === 0 || usersLoading} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Previous</Button>
                  <Button size="sm" variant="secondary" disabled={offset + PAGE_SIZE >= total || usersLoading} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</Button>
                </div>
              </nav>
            )}
          </section>
        )}
      </div>

      <Modal
        open={!!roleTarget}
        onClose={roleBusy ? undefined : () => setRoleTarget(null)}
        title={promoting ? 'Make admin?' : 'Remove admin?'}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setRoleTarget(null)} disabled={roleBusy}>Cancel</Button>
            <Button variant={promoting ? 'primary' : 'danger'} onClick={confirmRole} loading={roleBusy}>{promoting ? 'Make admin' : 'Remove admin'}</Button>
          </>
        )}
      >
        <p>
          {promoting
            ? <>Give <strong>{targetName}</strong> full admin access, including account roles and feedback?</>
            : <>Remove admin access from <strong>{targetName}</strong>? They will become a regular user.</>}
        </p>
        {roleError && <Alert variant="error">{roleError}</Alert>}
      </Modal>
    </AppShell>
  );
}

export default SuperAdminConsole;
