import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Inbox, ArrowLeft, RefreshCw } from 'lucide-react';
import AppShell from './common/AppShell.jsx';
import { Button, Card, Badge, StatCard, Alert, Modal, EmptyState, Skeleton } from './common/UIComponents.jsx';
import '../styles/globals.css';
import '../styles/pages/admin.css';

/**
 * SuperAdminConsole - admin workspace for feedback triage and the account list.
 * NOTE: access is gated client-side by RequireAdmin in App.jsx.
 */
export function SuperAdminConsole() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('inbox'); // 'inbox' | 'users'

  const [feedbackList, setFeedbackList] = useState([]);
  const [userList, setUserList] = useState([]);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionStatus, setActionStatus] = useState('');
  const [confirmItem, setConfirmItem] = useState(null);
  const [isUpdating, setIsUpdating] = useState(false);

  const loadFeedbackData = async () => {
    // Mock feedback records
    setFeedbackList([
      { id: 'fb_101', created_at: new Date().toISOString(), user_email: 'player1@srmist.edu.in', message: 'The Anti-Cheat hotkey blocker works amazingly! Would love a dark purple question theme.', status: 'unread' },
      { id: 'fb_102', created_at: new Date(Date.now() - 3600000).toISOString(), user_email: 'scholar2@srmist.edu.in', message: 'Could we increase the sprint timer to 20 seconds for complex DSA questions?', status: 'resolved' },
    ]);
  };

  const loadUserData = async () => {
    const mockUsers = [
      { id: 1, username: 'quizsrm@gmail.com', role: 'super_admin' },
      { id: 2, username: 'player1@srmist.edu.in', role: 'user' },
      { id: 3, username: 'scholar2@srmist.edu.in', role: 'user' },
    ];
    setUserList(mockUsers);
  };

  const loadAll = useCallback(async () => {
    setIsLoading(true);
    setLoadError('');
    try {
      await Promise.all([loadFeedbackData(), loadUserData()]);
    } catch (e) {
      setLoadError(e?.message || 'Something went wrong while loading admin data.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!actionStatus) return undefined;
    const t = setTimeout(() => setActionStatus(''), 2500);
    return () => clearTimeout(t);
  }, [actionStatus]);

  const handleUpdateStatus = async (id, status) => {
    setIsUpdating(true);
    await new Promise((r) => setTimeout(r, 400));
    setFeedbackList((prev) => prev.map((item) => (item.id === id ? { ...item, status } : item)));
    setIsUpdating(false);
    setConfirmItem(null);
    setActionStatus('Feedback marked as resolved.');
  };

  const unread = feedbackList.filter((f) => f.status === 'unread').length;

  return (
    <AppShell>
      <div className="page-container admin-page">
        <div className="admin-head">
          <div className="admin-title">
            <Button variant="secondary" className="btn-icon" onClick={() => navigate('/dashboard')} aria-label="Back to dashboard" icon={<ArrowLeft size={20} aria-hidden="true" />} />
            <h1>Admin console</h1>
          </div>
          <Button variant="secondary" size="sm" onClick={loadAll} loading={isLoading} icon={<RefreshCw size={16} aria-hidden="true" />}>Refresh</Button>
        </div>

        <div aria-live="polite">
          {actionStatus && <Alert variant="success">{actionStatus}</Alert>}
        </div>

        {loadError && (
          <Alert variant="error" title="Could not load admin data">
            {loadError} Check your connection and try again.
          </Alert>
        )}

        {isLoading ? (
          <div className="admin-stats" role="status" aria-label="Loading">
            <Skeleton height={96} radius="16px" />
            <Skeleton height={96} radius="16px" />
          </div>
        ) : (
          <div className="admin-stats">
            <StatCard label="Accounts" value={userList.length} icon={Users} color="cyan" />
            <StatCard label="Unread feedback" value={unread} subtext={`${feedbackList.length} total`} icon={Inbox} color="amber" />
          </div>
        )}

        <div className="tabs admin-tabs" role="tablist" aria-label="Admin sections">
          <button type="button" role="tab" aria-selected={activeTab === 'inbox'} className="tab" onClick={() => setActiveTab('inbox')}>
            Feedback ({unread})
          </button>
          <button type="button" role="tab" aria-selected={activeTab === 'users'} className="tab" onClick={() => setActiveTab('users')}>
            Accounts ({userList.length})
          </button>
        </div>

        {activeTab === 'inbox' && (
          <section className="admin-section" aria-labelledby="admin-inbox-h">
            <h2 id="admin-inbox-h">Feedback inbox</h2>
            {isLoading ? (
              <Skeleton height={140} radius="16px" />
            ) : feedbackList.length === 0 ? (
              <Card><EmptyState icon={Inbox} title="No feedback yet" description="Messages from players and hosts will show up here." /></Card>
            ) : (
              <div className="table-wrap">
                <table className="table admin-table">
                  <thead>
                    <tr><th scope="col">Time</th><th scope="col">From</th><th scope="col">Message</th><th scope="col">Status</th><th scope="col">Action</th></tr>
                  </thead>
                  <tbody>
                    {feedbackList.map((item) => (
                      <tr key={item.id}>
                        <td className="when">{new Date(item.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                        <td className="who">{item.user_email}</td>
                        <td className="msg">{item.message}</td>
                        <td><Badge variant={item.status === 'resolved' ? 'green' : 'amber'}>{item.status}</Badge></td>
                        <td>
                          {item.status !== 'resolved' ? (
                            <Button size="sm" variant="secondary" onClick={() => setConfirmItem(item)}>Resolve</Button>
                          ) : (
                            <span className="admin-note">Done</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === 'users' && (
          <section className="admin-section" aria-labelledby="admin-users-h">
            <h2 id="admin-users-h">Accounts</h2>
            {isLoading ? (
              <Skeleton height={140} radius="16px" />
            ) : userList.length === 0 ? (
              <Card><EmptyState icon={Users} title="No accounts found" description="Registered accounts will be listed here." /></Card>
            ) : (
              <div className="table-wrap">
                <table className="table admin-table">
                  <thead>
                    <tr><th scope="col">Account</th><th scope="col">Role</th></tr>
                  </thead>
                  <tbody>
                    {userList.map((user) => (
                      <tr key={user.id || user.username}>
                        <td className="who">{user.username}</td>
                        <td><Badge variant={user.role === 'super_admin' ? 'purple' : 'neutral'}>{user.role || 'user'}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

      <Modal
        open={!!confirmItem}
        onClose={() => !isUpdating && setConfirmItem(null)}
        title="Resolve this feedback?"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setConfirmItem(null)} disabled={isUpdating}>Cancel</Button>
            <Button onClick={() => handleUpdateStatus(confirmItem.id, 'resolved')} loading={isUpdating} data-autofocus>Mark resolved</Button>
          </>
        )}
      >
        {confirmItem && (
          <p>It will be marked as resolved for {confirmItem.user_email}: "{confirmItem.message}"</p>
        )}
      </Modal>
    </AppShell>
  );
}

export default SuperAdminConsole;
