import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { LogOut, Menu, X, LayoutDashboard, ShieldAlert, ChevronDown, MessageSquarePlus } from 'lucide-react';
import authService from '../../services/authService.js';
import FeedbackDialog from './FeedbackDialog.jsx';
import ConnectionIndicator from './ConnectionIndicator.jsx';
import { Avatar, Logo } from './UIComponents.jsx';
import '../../styles/globals.css';

/**
 * AppShell: header, skip link, <main id="main">, footer.
 * Props: children, connectionStatus, onOpenAuth(mode: 'signin' | 'register')
 */
export function AppShell({ children, connectionStatus = 'CONNECTED', onOpenAuth = null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const currentUser = authService.getCurrentUser();
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const menuBtn = useRef(null);
  const accountRef = useRef(null);

  const isSuperAdmin = currentUser?.role === 'super_admin';

  useEffect(() => { setMenuOpen(false); setAccountOpen(false); }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen && !accountOpen) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (menuOpen) { setMenuOpen(false); menuBtn.current?.focus(); }
      if (accountOpen) { setAccountOpen(false); accountRef.current?.querySelector('button')?.focus(); }
    };
    const onDown = (e) => {
      if (accountOpen && accountRef.current && !accountRef.current.contains(e.target)) setAccountOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [menuOpen, accountOpen]);

  const handleLogout = async () => {
    await authService.logout();
    setMenuOpen(false);
    setAccountOpen(false);
    navigate('/');
  };
  const go = (path) => { setMenuOpen(false); setAccountOpen(false); navigate(path); };
  const auth = (mode) => { setMenuOpen(false); if (onOpenAuth) onOpenAuth(mode); };
  const openFeedback = () => { setMenuOpen(false); setAccountOpen(false); setFeedbackOpen(true); };
  const current = (p) => (location.pathname === p ? 'page' : undefined);

  return (
    <div className="app">
      <a className="skip-link" href="#main">Skip to content</a>

      <header className="app-header">
        <div className="app-header-inner">
          <a
            className="app-brand logo"
            href={currentUser ? '/dashboard' : '/'}
            aria-label="LevelNLearn home"
            onClick={(e) => { e.preventDefault(); navigate(currentUser ? '/dashboard' : '/'); }}
          >
            <span className="mark" aria-hidden="true" />
            <span>LevelNLearn</span>
          </a>

          <nav className="app-nav" aria-label="Main">
            {currentUser && (
              <>
                <button type="button" className="nav-link" aria-current={current('/dashboard')} onClick={() => go('/dashboard')}>
                  <LayoutDashboard aria-hidden="true" /> Dashboard
                </button>
                {isSuperAdmin && (
                  <button type="button" className="nav-link" aria-current={current('/admin-console')} onClick={() => go('/admin-console')}>
                    <ShieldAlert aria-hidden="true" /> Admin console
                  </button>
                )}
              </>
            )}
          </nav>

          <div className="app-actions">
            <ConnectionIndicator status={connectionStatus} />

            {currentUser ? (
              <div className="account hide-mobile" ref={accountRef}>
                <button
                  type="button"
                  className="account-trigger"
                  aria-haspopup="menu"
                  aria-expanded={accountOpen}
                  onClick={() => setAccountOpen((o) => !o)}
                >
                  <Avatar name={currentUser.email || 'S'} size={32} />
                  <span className="truncate">{currentUser.email}</span>
                  <ChevronDown size={16} aria-hidden="true" />
                </button>
                {accountOpen && (
                  <div className="account-menu" role="menu">
                    <div className="menu-email">Signed in as {currentUser.email}</div>
                    <button type="button" role="menuitem" className="menu-item" onClick={() => go('/dashboard')}><LayoutDashboard aria-hidden="true" /> Dashboard</button>
                    <button type="button" role="menuitem" className="menu-item" onClick={openFeedback}><MessageSquarePlus aria-hidden="true" /> Send feedback</button>
                    <button type="button" role="menuitem" className="menu-item is-danger" onClick={handleLogout}><LogOut aria-hidden="true" /> Sign out</button>
                  </div>
                )}
              </div>
            ) : (
              <div className="cluster hide-mobile" style={{ '--gap': '10px' }}>
                <button id="nav-signin-btn" type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenAuth && onOpenAuth('signin')}>Sign in</button>
                <button id="nav-register-btn" type="button" className="btn btn-primary btn-sm" onClick={() => onOpenAuth && onOpenAuth('register')}>Register</button>
              </div>
            )}

            <button
              ref={menuBtn}
              type="button"
              className="btn btn-secondary btn-sm btn-icon menu-btn"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <div id="mobile-menu" className="mobile-panel">
            {currentUser ? (
              <>
                <div className="small" style={{ overflowWrap: 'anywhere' }}>Signed in as <strong>{currentUser.email}</strong></div>
                <button type="button" className="menu-item" onClick={() => go('/dashboard')}><LayoutDashboard aria-hidden="true" /> Dashboard</button>
                {isSuperAdmin && <button type="button" className="menu-item" onClick={() => go('/admin-console')}><ShieldAlert aria-hidden="true" /> Admin console</button>}
                <button type="button" className="menu-item" onClick={openFeedback}><MessageSquarePlus aria-hidden="true" /> Send feedback</button>
                <button type="button" className="menu-item is-danger" onClick={handleLogout}><LogOut aria-hidden="true" /> Sign out</button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-secondary btn-block" onClick={() => auth('signin')}>Sign in</button>
                <button type="button" className="btn btn-primary btn-block" onClick={() => auth('register')}>Register</button>
              </>
            )}
          </div>
        )}
      </header>

      {currentUser && <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />}

      <main id="main" className="app-main" tabIndex={-1}>{children}</main>

      <footer className="app-footer">
        <div className="app-footer-inner">
          <span>LevelNLearn, live quizzes for SRMIST classrooms.</span>
          <span>Restricted to verified SRMIST accounts.</span>
        </div>
      </footer>
    </div>
  );
}

export default AppShell;
