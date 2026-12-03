import { useEffect, useState } from 'react';

/**
 * Host-only polling of aggregate per-option answer counts (POST /api/game/host-stats).
 * No realtime subscription is created here. Returns { questionIndex, counts, answered, totalPlayers } or null.
 */
export function useHostStats({ enabled, roomPin, token, questionIndex, timeLeft, intervalMs = 1500 }) {
  const [stats, setStats] = useState(null);

  useEffect(() => {
    if (!enabled || !roomPin || !token) return undefined;
    let cancelled = false;
    let timer = null;
    const load = async () => {
      try {
        const res = await fetch('/api/game/host-stats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomPin, token }),
        });
        const json = await res.json();
        if (!cancelled && json?.success) setStats(json.data);
      } catch { /* next tick retries */ }
    };
    load();
    // Keep polling while the question is live; one last fetch happens when time hits 0.
    if (timeLeft > 0) timer = setInterval(load, intervalMs);
    return () => { cancelled = true; if (timer) clearInterval(timer); };
  }, [enabled, roomPin, token, questionIndex, timeLeft > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  return stats;
}

export default useHostStats;
