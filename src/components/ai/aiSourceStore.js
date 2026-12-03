/** Remember the AI source text per quiz (tab-scoped) so single questions can be regenerated from it. */
const key = (quizId) => `lnl.aiSource.${quizId}`;

export function saveAiSource(quizId, data) {
  if (!quizId) return;
  try { sessionStorage.setItem(key(quizId), JSON.stringify(data)); } catch { /* storage unavailable */ }
}

export function loadAiSource(quizId) {
  if (!quizId) return null;
  try {
    const raw = sessionStorage.getItem(key(quizId));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
