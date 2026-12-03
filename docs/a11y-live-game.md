# Live game (Arena.jsx) screen-reader issues and fixes

Found by reading `src/components/Arena.jsx` and `UIComponents.jsx` (not edited by the a11y worker, because Arena is being changed by others). Apply after merging. Line numbers are approximate (pre-merge).

## 1. New question is not announced and focus is lost

**Status: Done. `qHeadingRef` takes focus when the question changes; a keyed `role="status"` announces "Question N of M".**
When `currentQuestionIndex` changes, the previous answer button (focused) is replaced or disabled and focus falls back to `<body>`. Screen reader users hear nothing.

Fix: give the question heading a ref and move focus when the question changes.
```jsx
const qHeadingRef = useRef(null);
useEffect(() => { if (status === 'active') qHeadingRef.current?.focus({ preventScroll: true }); }, [gameState.currentQuestionIndex, status]);
...
<h2 ref={qHeadingRef} tabIndex={-1}>{currentQuestion?.question_text || t('arena.question.loading')}</h2>
```
Also add a polite live region that announces "Question N of M" (`arena.question.progress`) once per question, e.g. `<p className="sr-only" role="status">{`Question ${qn} of ${total}`}</p>` rendered keyed by `qn` so it re-announces.

## 2. Timer is a `role="timer"` that updates every second

**Status: Done. The ring stays silent. One polite live region announces 10 and 5 seconds left and "Time's up" at 0.**
`TimerRing` has `role="timer"` plus a changing `aria-label`. `role="timer"` is implicitly `aria-live="off"`, so it is silent (good), but its label is read on every focus and gives no warning. Fix:
- Keep the ring silent, and add a separate throttled live region that announces only at milestones: when `timeLeft` is 10, 5 and 0 (`arena.hint.timeUp` at 0).
```jsx
<span className="sr-only" role="status" aria-live="polite">{[10, 5].includes(timeLeft) ? t('arena.timer.secondsLeft', { seconds: timeLeft }) : ''}</span>
```
- Do not put `aria-live` on the ring itself (would read 15 times per question).

## 3. `.arena-stats` is `aria-live="polite"` and re-reads everything

**Status: Done. `aria-live` removed from `.arena-stats`.**
`<div className="arena-stats" aria-live="polite">` (score, streak, action points, rank) re-announces all four values whenever any changes, right when the result sheet also announces. Remove `aria-live` from `.arena-stats`; the result sheet already carries the outcome. Add `aria-atomic="false"` is not enough.

## 4. Result sheet uses `role="status"` and `aria-live="assertive"` together

**Status: Done. The sheet sits in an always-rendered `role="status"` `aria-live="polite"` wrapper (no `assertive`), and the points have sr-only text.**
`<div className="arena-sheet" role="status" aria-live="assertive">` is contradictory (status is polite) and assertive interrupts the question announcement. Use `role="status"` with `aria-live="polite"` only, and make sure the container exists in the DOM before its text changes (render the empty region always, fill it on reveal). Text to announce: `{Correct|Not quite|Time's up}. You are 3rd, +120 points`. Right now the points `+N` span has no context; give it `aria-label` or sr-only text "points".

## 5. Hint line duplicates the sheet

**Status: Done. The hint is plain text linked to the options group with `aria-describedby`. The live region carries "answer locked" and goes quiet once the sheet speaks.**
`.arena-hint` is `role="status" aria-live="polite"` and changes to "Answer locked." right when the sheet announces the result. Keep one live region for the "answer received" confirmation and drop `aria-live` from the static hint ("Tap an answer, or press 1-4 or A-D."), which is instructional, not an update. Associate it with the options group via `aria-describedby`.

## 6. Answer options

**Status: Done. `AnswerOption` always exposes `aria-pressed` and a translated accessible name that includes the correct or wrong state. Locked answers use `aria-disabled` and ignore clicks, so focus stays put. The key handler already ignored modifier keys and form fields.**
- The group is `role="group" aria-label="Answer options"`. Good, but each `AnswerOption` button text is `A` bubble plus the answer text; make the accessible name explicit: `aria-label={`${letter}: ${option}`}` is not needed if the bubble is `aria-hidden`; confirm the bubble letter is read once, not twice.
- Selected state: `AnswerOption` uses a CSS class only. Add `aria-pressed={selected}` (or use `role="radio"` inside `role="radiogroup"` for single answer types) so the selected answer is exposed.
- After reveal, correct and wrong are conveyed by a CSS `::after` check or cross (`content`), which screen readers may or may not read. Add sr-only text inside the button: `<span className="sr-only">{correct ? 'Correct answer' : wrong ? 'Your answer, incorrect' : ''}</span>` (translate via `arena.feedback.*`).
- Buttons are `disabled` after answering, which removes them from tab order and can lose focus mid-action. Prefer `aria-disabled="true"` and ignore clicks, so focus stays on the chosen answer.
- Keyboard: the page-level `keydown` handler for 1-4 and A-D must ignore events when focus is in an input, and must not fire for modified keys (Ctrl/Meta/Alt) so it does not hijack browser shortcuts.

## 7. Lobby

**Status: Done. The PIN is sr-only text plus the digits instead of an `aria-label` on a div. The player count stays a short status line and the chip list is not live.**
- `<p role="status">Waiting for host to launch...</p>` plus a separate `.arena-count role="status"`: two status regions update; fine, but the player count should be `aria-live="polite"` and short ("3 players in lobby"). Do not re-announce the whole chip list (it is not live; keep it that way).
- `arena-pulse` decorative element is `aria-hidden` (good). The PIN block uses `aria-label` on a `div` without a role: `aria-label` on a generic div is ignored. Use `role="img"` or make it text: `<p><span className="sr-only">Room PIN </span>{roomPin}</p>`.

## 8. Leaderboard

**Status: Done. The section uses `aria-labelledby`; each row has an `aria-label` ("You, 3rd, 340 points") with the visual children hidden. The board is not live.**
- `<section aria-label="Leaderboard">` containing an `<h3>`: use `aria-labelledby` pointing to the heading instead of a duplicate label.
- Rows: rank number, name and points are three spans with no relationship. Add sr-only labels or use a table. Minimum: `<li aria-label="3rd, Asha, 340 points">` with the visual children `aria-hidden`.
- The "You" row is marked only by `aria-current="true"`; fine, but also say it in the label ("You, 3rd, 340 points").
- Do not make the leaderboard live. Updating it each question would be noisy; the result sheet already states your rank.

## 9. Modal "You left the quiz"

**Status: Done. The resume button has `data-autofocus`; `Modal` restores focus to the previous element on close.**
Modal title and focus trap come from `Modal` (OK). Make sure focus lands on the "resume" button when it opens (it is the only action). Verify focus is restored to the previously focused option when it closes.

## 10. Final results

**Status: Done. Focus moves to the `Game over` heading (`tabIndex={-1}`) and the summary line is no longer a status region. Confetti is `aria-hidden`.**
`<p role="status">You finished 3rd with 340 points.</p>` is rendered with the page, so it may not be announced. Move focus to the `<h1>Game over</h1>` (`tabIndex={-1}`) when `status === 'completed'`. Confetti is decorative and already gated by `useReducedMotion`; also mark it `aria-hidden="true"`.

## 11. Reduced motion and high contrast

**Status: Done. Reduced motion also removes the option transitions and hover transforms (the pulse animation was already covered). No new colored states were added.**
- `prefers-reduced-motion` is handled for confetti; also reduce the `arena-pulse` animation and the options transform in `arena.css`.
- High-contrast theme (`html[data-contrast="high"]`) is provided in globals.css: options get distinct fills plus pattern stripes, 4px borders. If Arena adds new colored states, add them under that block and ensure a non-color cue (icon, text) exists.

## 12. Translation keys

**Status: Done. Arena, the arena components, PracticeMode, OfflineBanner, progress and homework player use `useT()`; the ordinal is a plain number outside English.**
All player-facing strings listed here already exist under `arena.*` in `src/i18n/en.js`, `ta.js`, `hi.js`. Wire with `const t = useT();` from `src/i18n/index.jsx`. Plural for lobby players: use `arena.lobby.players.one` when count is 1, otherwise `.other`. The ordinal helper (`1st`, `2nd`) is English-only: for `ta`/`hi` pass the plain number, or render `#3`.
