import React, { useEffect, useState } from 'react';
import '../../styles/pages/pwa.css';

/** Shows a polite notice while the browser reports no network connection. */
export default function OfflineBanner() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return (
    <div role="status" aria-live="polite">
      {!online && <p className="offline-banner">You're offline. Connect to join a game.</p>}
    </div>
  );
}
