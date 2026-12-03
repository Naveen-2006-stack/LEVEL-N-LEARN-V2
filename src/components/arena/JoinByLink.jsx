import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, Navigate } from 'react-router-dom';
import { SearchX } from 'lucide-react';
import authService from '../../services/authService.js';
import AppShell from '../common/AppShell.jsx';
import AuthDrawer from '../AuthDrawer.jsx';
import { EmptyState, Spinner } from '../common/UIComponents.jsx';
import { useT } from '../../i18n/index.jsx';
import '../../styles/pages/projector.css';

/**
 * Route /join/:pin (target of the host's QR code).
 *  - invalid PIN shape      -> landing page
 *  - signed out             -> sign-in drawer; AuthDrawer carries the PIN into /arena/:pin afterwards
 *  - signed in              -> validate the PIN (same endpoint as the dashboard), then /arena/:pin
 */
export function JoinByLink() {
  const t = useT();
  const { pin } = useParams();
  const navigate = useNavigate();
  const valid = /^\d{6}$/.test(pin || '');
  const signedIn = !!authService.getCurrentUser();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!valid || !signedIn) return undefined;
    let cancelled = false;
    authService.validateRoomPin(pin).then((res) => {
      if (cancelled) return;
      if (res.success) navigate(`/arena/${pin}`, { replace: true });
      else setError(res.error || t('join.notFound'));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, signedIn, pin, navigate]);

  if (!valid) return <Navigate to="/" replace />;

  if (!signedIn) {
    return (
      <>
        <AppShell>
          <div className="stage join-link-stage">
            <p className="join-link-note" role="status">{t('join.signIn', { pin })}</p>
          </div>
        </AppShell>
        <AuthDrawer isOpen onClose={() => navigate('/', { replace: true })} initialTab="signin" pendingRoomPin={pin} />
      </>
    );
  }

  return (
    <AppShell>
      <div className="stage join-link-stage">
        {error ? (
          <EmptyState icon={SearchX} title={t('join.notFoundTitle')} description={error} actionText={t('common.backDashboard')} onAction={() => navigate('/dashboard')} />
        ) : (
          <div role="status" aria-busy="true"><Spinner label={t('join.joining', { pin })} /></div>
        )}
      </div>
    </AppShell>
  );
}

export default JoinByLink;
