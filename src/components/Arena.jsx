import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useReducedMotion } from 'framer-motion';
import {
  CheckCircle2, XCircle, Clock, Users, ArrowLeft, ArrowRight, Zap, Flame, Trophy, WifiOff, SearchX, Settings, LogOut,
} from 'lucide-react';
import authService from '../services/authService.js';
import { useAntiCheat } from '../hooks/useAntiCheat.js';
import { track } from '../utils/analytics.js';
import { supabase, supabaseConfigured } from '../lib/supabaseClient.js';
import {
  Alert, Avatar, Button, Skeleton, Modal, AnswerOption, TimerRing, ProgressBar, EmptyState,
} from './common/UIComponents.jsx';
import AnswerInput from './arena/AnswerInput.jsx';
import { QUESTION_TYPE_LABELS } from '../shared/questionTypes.js';
import LobbyIdentity, { AvatarBadge } from './arena/LobbyIdentity.jsx'; // lobby-identity
import { TeamsPanel, TeamBoard } from './arena/TeamsPanel.jsx'; // lobby-identity
import { defaultNickname, defaultAvatar } from '../shared/avatars.js'; // lobby-identity
import '../styles/globals.css';
import '../styles/pages/arena.css';
import PracticeMode from './practice/PracticeMode.jsx';
// --- projector / QR / sound (feature) ---
import { Presentation } from 'lucide-react';
import QrJoin from './arena/QrJoin.jsx';
import ProjectorView from './arena/ProjectorView.jsx';
import SoundControls from './arena/SoundControls.jsx';
import { useArenaSound } from '../hooks/useArenaSound.js';
import { useHostStats } from '../hooks/useHostStats.js';
// --- end projector / QR / sound ---

// Fallback round length when a question carries no time_limit_seconds
// (matches the server default in quizService.normalizeTimeLimit).
const DEFAULT_QUESTION_SECONDS = 20;
const limitSecondsOf = (value) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(300, Math.max(5, n)) : DEFAULT_QUESTION_SECONDS;
};
const MAX_RETRIES = 6;
const LETTERS = ['A', 'B', 'C', 'D'];
const CONFETTI_COLORS = ['var(--av-1)', 'var(--av-2)', 'var(--av-3)', 'var(--av-4)', 'var(--av-5)', 'var(--av-6)'];

const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
const displayName = (email) => String(email || 'Player').split('@')[0] || 'Player';

/* ---------- Leaderboard panel: top 5 plus a sticky "you" row ---------- */
function Leaderboard({ leaderboard, myId, myName }) {
  const isMe = (p) => (myId && p.playerId === myId) || (!myId && p.username === myName);
  const top = leaderboard.slice(0, 5);
  const meIdx = leaderboard.findIndex(isMe);
  const meOutside = meIdx >= 5 ? leaderboard[meIdx] : null;
  const row = (p, idx) => (
    <li key={p.playerId || `${p.username}-${idx}`} className={`board-row${isMe(p) ? ' is-me' : ''}`} aria-current={isMe(p) ? 'true' : undefined}>
      <span className="rank">{idx + 1}</span>
      {p.avatar && <AvatarBadge avatar={p.avatar} size={24} />}
      <span className="name" title={p.username}>{isMe(p) ? 'You' : displayName(p.username)}</span>
      {p.hasViolation && <span className="flag">Flagged</span>}
      <span className="pts">{p.score}</span>
    </li>
  );
  return (
    <section className="arena-board" aria-label="Leaderboard">
      <h3>Live arena leaderboard</h3>
      {leaderboard.length === 0 ? (
        <p className="board-empty">Rankings appear after the first answer.</p>
      ) : (
        <>
          <ol>{top.map(row)}</ol>
          {meOutside && <ol className="board-me">{row(meOutside, meIdx)}</ol>}
        </>
      )}
    </section>
  );
}

function Confetti() {
  const pieces = useMemo(() => Array.from({ length: 18 }, (_, i) => ({
    x: `${(i * 37 + 7) % 100}%`, d: `${(i % 6) * 120}ms`, c: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
  })), []);
  return (
    <div className="confetti" aria-hidden="true">
      {pieces.map((p, i) => <i key={i} style={{ '--x': p.x, '--d': p.d, '--c': p.c }} />)}
    </div>
  );
}

function Podium({ leaderboard, myId, myName }) {
  const isMe = (p) => (myId && p.playerId === myId) || (!myId && p.username === myName);
  const top = leaderboard.slice(0, 3);
  // Visual order: 2nd, 1st, 3rd
  const order = [1, 0, 2].filter((i) => top[i]);
  return (
    <div className="podium" role="list" aria-label="Top three players">
      {order.map((i) => {
        const p = top[i];
        return (
          <div key={p.playerId || i} role="listitem" className={`podium-col p${i + 1}${isMe(p) ? ' is-me' : ''}`}>
            {p.avatar ? <AvatarBadge avatar={p.avatar} size={44} /> : <Avatar name={p.username} size={44} />}
            <div className="who" title={p.username}>{isMe(p) ? 'You' : displayName(p.username)}</div>
            <div className="score">{p.score} pts</div>
            <div className="podium-block" aria-label={`Place ${i + 1}`}>{i + 1}</div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Arena: live game for players and the host.
 * Server stays authoritative for score; this component only sends the selected
 * option and the response time, and displays whatever the server returns.
 */
export function Arena({ roomPin, onStatusChange }) {
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const currentUser = authService.getCurrentUser();
  const [practiceSessionId, setPracticeSessionId] = useState(null);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const username = currentUser?.email || 'netid@srmist.edu.in';
  const userId = currentUser?.id;
  const userToken = currentUser?.token;

  const [connectionState, setConnectionState] = useState(supabaseConfigured ? 'CONNECTING' : 'CONFIG');
  const [errorMsg, setErrorMsg] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);
  const [retryInfo, setRetryInfo] = useState(null); // { attempt, inMs }

  const [gameState, setGameState] = useState({ status: 'connecting', currentQuestionIndex: 0, questions: [], hostId: null });
  const [players, setPlayers] = useState({});
  const [leaderboard, setLeaderboard] = useState([]);
  const [profiles, setProfiles] = useState({}); // lobby-identity
  const [teamCount, setTeamCount] = useState(0);
  const [teamBoard, setTeamBoard] = useState([]);
  const [playerId, setPlayerId] = useState(null);

  const [hasAnswered, setHasAnswered] = useState(false);
  const [selectedOption, setSelectedOption] = useState(null);
  const [answerFeedback, setAnswerFeedback] = useState(null); // { isCorrect, pointsAwarded, correctOption, timedOut }
  const [submitError, setSubmitError] = useState('');
  const [hostError, setHostError] = useState('');
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [ap, setAp] = useState(0);
  const [streakMessage, setStreakMessage] = useState('');
  const [timeLeft, setTimeLeft] = useState(DEFAULT_QUESTION_SECONDS);
  const [questionSeconds, setQuestionSeconds] = useState(DEFAULT_QUESTION_SECONDS);
  const limitMsRef = useRef(DEFAULT_QUESTION_SECONDS * 1000);
  const questionsRef = useRef([]);
  const [rankStart, setRankStart] = useState(null);
  const [exitOpen, setExitOpen] = useState(false);
  const [hostBusy, setHostBusy] = useState(false);
  const [projector, setProjector] = useState(false); // projector / QR / sound

  // Mutable mirrors so timers/handlers never read stale state.
  const channelRef = useRef(null);
  const playerTokenRef = useRef(null);
  const timerRef = useRef(null);
  const streakTimerRef = useRef(null);
  const startedAtRef = useRef(0);
  const timerQuestionRef = useRef(-1);
  const answeredRef = useRef(false);
  const questionIndexRef = useRef(0);
  const isHostRef = useRef(false);
  const connectedRef = useRef(false);
  const handlerRef = useRef(null);
  const leaderboardRef = useRef([]);
  const playerIdRef = useRef(null);

  const sessionStorageKey = `arena_player_${roomPin}`;
  const loadStoredPlayerSession = () => {
    try {
      const raw = sessionStorage.getItem(sessionStorageKey);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  };
  const storePlayerSession = (pId, pToken) => {
    try { sessionStorage.setItem(sessionStorageKey, JSON.stringify({ playerId: pId, playerToken: pToken })); } catch (e) { /* storage unavailable */ }
  };

  // lobby-identity: nickname/avatar chosen for this room, kept for the tab session
  const identityStorageKey = `arena_identity_${roomPin}`;
  const loadStoredIdentity = () => {
    try {
      const raw = sessionStorage.getItem(identityStorageKey);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  };
  const submitIdentity = (identity) => {
    try { sessionStorage.setItem(identityStorageKey, JSON.stringify(identity)); } catch (e) { /* storage unavailable */ }
    setRetryNonce((n) => n + 1);
  };
  const setTeamsAction = (count) => hostAction('/api/game/host-action', { actionType: 'set_teams', teamCount: count }, 'Could not change teams.');
  const moveToTeam = (pid, team) => hostAction('/api/game/host-action', { actionType: 'move_player', playerId: pid, team }, 'Could not move that player.');

  const isHost = useMemo(() => {
    // Host controls only appear when the server says this account owns the room (host_id match).
    return Boolean(userId && gameState?.hostId && gameState.hostId === userId);
  }, [userId, gameState?.hostId]);
  isHostRef.current = isHost;
  questionIndexRef.current = gameState.currentQuestionIndex;
  questionsRef.current = gameState.questions || questionsRef.current;
  leaderboardRef.current = leaderboard;
  playerIdRef.current = playerId;

  const myRank = useMemo(() => {
    const idx = leaderboard.findIndex((p) => (playerId && p.playerId === playerId) || (!playerId && p.username === username));
    return idx >= 0 ? idx + 1 : null;
  }, [leaderboard, playerId, username]);

  /* ---------- timer ---------- */
  const stopTimer = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  }, []);

  const postJson = useCallback((url, body) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), []);

  const applyAnswerResult = useCallback((data, timedOut = false) => {
    setAnswerFeedback({
      isCorrect: !!data.isCorrect,
      pointsAwarded: data.pointsAwarded || 0,
      correctOption: Number.isInteger(data.correctOption) ? data.correctOption : null,
      correctOptions: Array.isArray(data.correctOptions) ? data.correctOptions : null,
      correctAnswerText: data.correctAnswerText || null,
      timedOut,
    });
    if (typeof data.newTotalScore === 'number') setScore(data.newTotalScore);
    if (typeof data.currentStreak === 'number') setStreak(data.currentStreak);
    if (typeof data.newTotalAP === 'number') setAp(data.newTotalAP);
    if (data.isStreakActive) {
      setStreakMessage('Hot streak: 1.5x points on your next question.');
      if (streakTimerRef.current) clearTimeout(streakTimerRef.current);
      streakTimerRef.current = setTimeout(() => setStreakMessage(''), 3000);
    }
  }, []);

  const handleAnswerTimeout = useCallback(() => {
    if (answeredRef.current || isHostRef.current) return;
    answeredRef.current = true;
    setHasAnswered(true);
    if (!playerTokenRef.current) return;
    postJson('/api/game/submit', {
      roomPin,
      playerToken: playerTokenRef.current,
      questionIndex: questionIndexRef.current,
      selectedOption: -1,
      responseTimeMs: limitMsRef.current,
    }).then((res) => res.json()).then((data) => {
      if (data?.success) applyAnswerResult(data, true);
      else setAnswerFeedback({ isCorrect: false, pointsAwarded: 0, correctOption: null, timedOut: true });
    }).catch(() => {
      setAnswerFeedback({ isCorrect: false, pointsAwarded: 0, correctOption: null, timedOut: true });
    });
  }, [roomPin, postJson, applyAnswerResult]);

  // limitSeconds: the question's own time limit (falls back to the cached
  // question list, then the default). remainingMs: server-reported time left,
  // used when (re)joining mid-question so the countdown is not reset.
  const startTimer = useCallback((questionIndex, limitSeconds, remainingMs) => {
    stopTimer();
    timerQuestionRef.current = questionIndex;
    const seconds = limitSecondsOf(limitSeconds ?? questionsRef.current?.[questionIndex]?.time_limit_seconds);
    const limitMs = seconds * 1000;
    limitMsRef.current = limitMs;
    setQuestionSeconds(seconds);
    const left = Number.isFinite(remainingMs) ? Math.min(limitMs, Math.max(0, remainingMs)) : limitMs;
    startedAtRef.current = Date.now() - (limitMs - left);
    setTimeLeft(Math.ceil(left / 1000));
    timerRef.current = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((limitMsRef.current - (Date.now() - startedAtRef.current)) / 1000));
      setTimeLeft(remaining);
      if (remaining <= 0) {
        stopTimer();
        handleAnswerTimeout();
      }
    }, 250);
  }, [stopTimer, handleAnswerTimeout]);

  const resetQuestionState = useCallback(() => {
    answeredRef.current = false;
    setHasAnswered(false);
    setSelectedOption(null);
    setAnswerFeedback(null);
    setSubmitError('');
    setRankStart(null);
  }, []);

  /* ---------- server events ---------- */
  const handleServerEvent = (payload) => {
    // Real Supabase broadcasts nest the body under `payload.payload`; direct
    // dispatches (room_state_sync after HTTP join) pass `{ event, data }`.
    const { event, message } = payload;
    const data = payload.data !== undefined ? payload.data : payload.payload;
    if (!data && event !== 'error') return;

    switch (event) {
      case 'room_state_sync': {
        setPlayerId(data.playerId);
        if (data.playerToken) {
          playerTokenRef.current = data.playerToken;
          storePlayerSession(data.playerId, data.playerToken);
        }
        setPlayers(data.activePlayers || {});
        if (data.gameState?.sessionId) setPracticeSessionId(data.gameState.sessionId);
        setProfiles(data.profiles || {}); // lobby-identity
        setTeamCount(data.teamCount || 0);
        setGameState(data.gameState);
        if (Array.isArray(data.gameState?.questions)) questionsRef.current = data.gameState.questions;
        if (data.gameState?.status === 'active') {
          const idx = data.gameState.currentQuestionIndex || 0;
          if (timerQuestionRef.current !== idx || !timerRef.current) {
            if (timerQuestionRef.current !== idx) resetQuestionState();
            const rem = data.gameState.remainingMs;
            startTimer(idx, undefined, typeof rem === 'number' ? rem : undefined);
          }
        } else if (data.gameState?.status === 'completed') {
          stopTimer();
        }
        break;
      }
      case 'player_joined':
        setPlayers(data.activePlayers || {});
        if (data.profiles) setProfiles(data.profiles); // lobby-identity
        if (data.teamCount !== undefined) setTeamCount(data.teamCount);
        break;
      case 'lobby_update': // lobby-identity: host changed teams
        setPlayers(data.players || {});
        setProfiles(data.profiles || {});
        setTeamCount(data.teamCount || 0);
        break;
      case 'game_started':
      case 'question_active':
        setGameState((prev) => ({ ...prev, status: data.status, currentQuestionIndex: data.currentQuestionIndex }));
        resetQuestionState();
        setRankStart(null);
        startTimer(data.currentQuestionIndex, data.timeLimitSeconds);
        break;
      case 'room_settings':
        setGameState((prev) => ({ ...prev, sound: !!data.sound }));
        break;
      case 'answer_result':
        // Room-wide broadcast: ignore other players' results. The player's own
        // result (with the correct option) comes from the HTTP submit response.
        break;
      case 'leaderboard_update':
        setLeaderboard(data.leaderboard || []);
        setTeamBoard(data.teamBoard || []); // lobby-identity
        break;
      case 'game_over':
        track('finish_game');
        setGameState((prev) => ({ ...prev, status: 'completed' }));
        setLeaderboard(data.finalLeaderboard || []);
        setTeamBoard(data.teamBoard || []); // lobby-identity
        stopTimer();
        break;
      case 'kicked':
      case 'player_kicked':
        if (!data.playerId || data.playerId === playerIdRef.current) {
          setConnectionState('KICKED');
          stopTimer();
        }
        break;
      case 'room_closed':
        setGameState((prev) => (prev.status === 'completed' ? prev : { ...prev, status: 'completed' }));
        stopTimer();
        break;
      case 'error':
        setErrorMsg(message || data?.message || 'Something went wrong.');
        break;
      default:
        break;
    }
  };
  handlerRef.current = handleServerEvent;

  // Remember rank when a question begins so feedback can show the change.
  useEffect(() => {
    if (gameState.status === 'active' && rankStart === null && myRank !== null && !hasAnswered) setRankStart(myRank);
  }, [gameState.status, gameState.currentQuestionIndex, myRank, hasAnswered, rankStart]);

  /* ---------- realtime connection with backoff ---------- */
  useEffect(() => {
    if (!supabase) return undefined;
    let cancelled = false;
    let retryTimer = null;
    let channel = null;

    const teardown = () => {
      if (channel) { supabase.removeChannel(channel); channel = null; channelRef.current = null; }
    };

    const fail = (attempt, reasonMsg) => {
      connectedRef.current = false;
      teardown();
      if (cancelled) return;
      if (attempt >= MAX_RETRIES) {
        setRetryInfo(null);
        setErrorMsg(reasonMsg || '');
        setConnectionState('DISCONNECTED');
        return;
      }
      const delay = Math.min(30000, 1000 * 2 ** attempt);
      setRetryInfo({ attempt: attempt + 1, inMs: delay });
      setConnectionState((s) => (s === 'CONNECTING' ? s : 'RECONNECTING'));
      retryTimer = setTimeout(() => open(attempt + 1), delay);
    };

    const join = async (attempt) => {
      const stored = loadStoredPlayerSession();
      const identity = loadStoredIdentity(); // lobby-identity
      try {
        // lobby-identity: a new player picks nickname + avatar before joining (host is exempt)
        if (!stored?.playerToken && !identity) {
          const probeRes = await postJson('/api/game/join', { roomPin, username, userId, token: userToken, probe: true });
          let probe = null;
          try { probe = await probeRes.json(); } catch (e) { /* ignore */ }
          if (cancelled) return;
          if (probe?.success && probe.data?.needsIdentity) {
            setRetryInfo(null);
            setConnectionState('IDENTITY');
            return;
          }
        }
        const res = await postJson('/api/game/join', {
          roomPin,
          username,
          userId,
          token: userToken,
          rejoinPlayerId: stored?.playerId,
          rejoinToken: stored?.playerToken,
          nickname: identity?.nickname,
          avatar: identity?.avatar,
        });
        let data = null;
        try { data = await res.json(); } catch (e) { /* non-JSON error body */ }
        if (cancelled) return;
        if (data?.success) {
          setRetryInfo(null);
          setErrorMsg('');
          setConnectionState('CONNECTED');
          connectedRef.current = true;
          handlerRef.current({ event: 'room_state_sync', data: data.data });
        } else {
          const msg = data?.error || 'Could not join this room.';
          teardown();
          connectedRef.current = false;
          setErrorMsg(msg);
          setConnectionState(res.status === 404 || /not found|does not exist|no active|invalid pin/i.test(msg) ? 'NOT_FOUND' : 'ERROR');
        }
      } catch (e) {
        if (!cancelled) fail(attempt, 'Could not reach the game server.');
      }
    };

    function open(attempt) {
      if (cancelled) return;
      teardown();
      channel = supabase.channel(`room:${roomPin}`);
      channelRef.current = channel;
      channel.on('broadcast', { event: '*' }, (payload) => handlerRef.current?.(payload));
      channel.subscribe((status) => {
        if (cancelled || channelRef.current !== channel) return;
        if (status === 'SUBSCRIBED') join(attempt);
        else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          fail(attempt, 'The live connection was lost.');
        }
      });
    }

    setConnectionState('CONNECTING');
    setRetryInfo(null);
    open(0);

    return () => {
      cancelled = true;
      connectedRef.current = false;
      if (retryTimer) clearTimeout(retryTimer);
      teardown();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomPin, username, userId, userToken, retryNonce]);

  // Clear all timers on unmount.
  useEffect(() => () => {
    stopTimer();
    if (streakTimerRef.current) clearTimeout(streakTimerRef.current);
  }, [stopTimer]);

  // Report connection status upward (for the app header).
  useEffect(() => {
    if (!onStatusChange) return;
    const map = { CONNECTED: 'CONNECTED', CONNECTING: 'CONNECTING', RECONNECTING: 'CONNECTING' };
    onStatusChange(map[connectionState] || 'DISCONNECTED');
  }, [connectionState, onStatusChange]);

  /* ---------- anti-cheat (players only, while a question is live) ---------- */
  const { isObscured, resetObscured } = useAntiCheat({
    enabled: !isHost && gameState.status === 'active',
    onViolation: (breachType) => {
      if (connectedRef.current && !isHostRef.current && playerTokenRef.current) {
        postJson('/api/game/violation', {
          roomPin,
          playerToken: playerTokenRef.current,
          username,
          breachType,
          timestamp: Date.now(),
        }).catch(() => { /* reporting is best effort */ });
      }
    },
  });

  /* ---------- actions ---------- */
  const submitAnswer = useCallback((answer) => {
    if (answeredRef.current || isHostRef.current || !playerTokenRef.current) return;
    const elapsed = Date.now() - startedAtRef.current;
    if (elapsed >= limitMsRef.current) return;
    answeredRef.current = true;
    setHasAnswered(true);
    setSelectedOption(answer);
    setSubmitError('');
    postJson('/api/game/submit', {
      roomPin,
      playerToken: playerTokenRef.current,
      questionIndex: questionIndexRef.current,
      answer,
      ...(Number.isInteger(answer) ? { selectedOption: answer } : {}),
      responseTimeMs: Math.max(0, Math.min(limitMsRef.current, elapsed)),
    }).then((res) => res.json()).then((data) => {
      if (data?.success) applyAnswerResult(data);
      else throw new Error(data?.error || 'Answer was not accepted.');
    }).catch((err) => {
      // Let the player try again if the request never landed and time remains.
      if (Date.now() - startedAtRef.current < limitMsRef.current) {
        answeredRef.current = false;
        setHasAnswered(false);
        setSelectedOption(null);
      }
      setSubmitError(err?.message && err.message !== 'Failed to fetch' ? err.message : 'Your answer did not send. Check your connection and tap again.');
    });
  }, [roomPin, postJson, applyAnswerResult]);

  const hostAction = async (url, body, failMsg) => {
    setHostError('');
    setHostBusy(true);
    try {
      const res = await postJson(url, { roomPin, token: userToken, ...body });
      if (!res.ok) {
        let data = null;
        try { data = await res.json(); } catch (e) { /* ignore */ }
        setHostError(data?.error || failMsg);
      }
    } catch (e) {
      setHostError(failMsg);
    } finally {
      setHostBusy(false);
    }
  };
  const hostStartGame = () => {
    if (Object.keys(players).length === 0) {
      setHostError('Cannot start: at least one player must join the lobby.');
      return;
    }
    hostAction('/api/game/host-action', { actionType: 'start_game' }, 'Could not start the game. Try again.');
  };
  const hostNextQuestion = () => hostAction('/api/game/host-action', { actionType: 'next_question' }, 'Could not move to the next question.');
  const hostEndGame = () => hostAction('/api/game/end', {}, 'Could not end the game.');

  const retryNow = () => { setErrorMsg(''); setRetryNonce((n) => n + 1); };

  /* ---------- keyboard: 1-4 / A-D choose an answer ---------- */
  const status = gameState.status;
  const currentQuestion = gameState.questions?.[gameState.currentQuestionIndex];
  const qType = currentQuestion?.question_type || 'mcq';
  // Keyboard shortcuts 1-4 / A-D only make sense for single-choice types.
  const optionCount = qType === 'mcq' || qType === 'true_false' ? (currentQuestion?.options?.length || 0) : 0;
  const totalQuestions = gameState.questions?.length || 0;
  const isLastQuestion = totalQuestions > 0 && gameState.currentQuestionIndex >= totalQuestions - 1;
  const canAnswer = status === 'active' && !isHost && !hasAnswered && timeLeft > 0 && !isObscured && !exitOpen;

  useEffect(() => {
    if (!canAnswer) return undefined;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const k = e.key.toUpperCase();
      let idx = LETTERS.indexOf(k);
      if (idx < 0 && /^[1-4]$/.test(k)) idx = Number(k) - 1;
      if (idx >= 0 && idx < optionCount) { e.preventDefault(); submitAnswer(idx); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canAnswer, optionCount, submitAnswer]);

  /* ---------- projector / QR / sound ---------- */
  const soundRoom = !!gameState.sound;
  const soundCtl = useArenaSound({ roomEnabled: soundRoom, status: gameState.status, timeLeft, feedback: answerFeedback, isHost });
  const hostStats = useHostStats({ enabled: isHost && projector && gameState.status === 'active', roomPin, token: userToken, questionIndex: gameState.currentQuestionIndex, timeLeft });
  const hostToggleSound = async () => {
    soundCtl.unlock();
    setHostError('');
    try {
      const res = await postJson('/api/game/host-action', { roomPin, token: userToken, actionType: 'set_sound', value: !soundRoom });
      if (res.ok) setGameState((prev) => ({ ...prev, sound: !soundRoom }));
      else setHostError('Could not change the sound setting.');
    } catch (e) { setHostError('Could not change the sound setting.'); }
  };

  /* ---------- screens ---------- */
  const statusState = connectionState === 'CONNECTED' ? '' : connectionState === 'CONNECTING' || connectionState === 'RECONNECTING' ? 'is-warn' : 'is-bad';
  const statusLabel = connectionState === 'CONNECTED' ? 'Connected' : connectionState === 'CONNECTING' ? 'Connecting' : connectionState === 'RECONNECTING' ? 'Reconnecting' : 'Offline';

  const topBar = (
    <div className="arena-bar">
      <Button variant="secondary" size="sm" icon={<ArrowLeft />} onClick={() => setExitOpen(true)}>Exit</Button>
      <span className="arena-pin">Live room PIN: <b>{roomPin}</b></span>
      <span className="arena-bar-tools">
        <SoundControls isHost={isHost} roomEnabled={soundRoom} onToggleRoom={hostToggleSound} busy={hostBusy} muted={soundCtl.muted} onToggleMute={soundCtl.toggleMute} />
        {isHost && <Button size="sm" variant="secondary" icon={<Presentation />} onClick={() => setProjector(true)} id="projector-toggle-btn">Projector mode</Button>}
      </span>
      <span className={`arena-status ${statusState}`} role="status"><i aria-hidden="true" /><span>{statusLabel}</span></span>
    </div>
  );

  const exitModal = (
    <Modal
      open={exitOpen}
      onClose={() => setExitOpen(false)}
      title="Leave this game?"
      size="sm"
      footer={(
        <>
          <Button variant="secondary" onClick={() => setExitOpen(false)}>Stay in game</Button>
          <Button variant="danger" icon={<LogOut />} onClick={() => navigate('/dashboard')}>Leave</Button>
        </>
      )}
    >
      <p>{isHost ? 'Players stay in the room, but you will leave the host controls.' : 'Your score so far is kept if you rejoin before the game ends.'}</p>
    </Modal>
  );

  const frame = (body) => (
    <div className="stage arena-stage">
      <div className="arena-inner">
        {topBar}
        {body}
      </div>
      {exitModal}
      {isHost && projector && (
        <ProjectorView
          pin={roomPin} status={status} players={players} question={currentQuestion}
          questionIndex={gameState.currentQuestionIndex} total={totalQuestions} timeLeft={timeLeft}
          totalSeconds={QUESTION_SECONDS} stats={hostStats} leaderboard={leaderboard} onClose={() => setProjector(false)}
        />
      )}
    </div>
  );

  const goDashboard = <Button onClick={() => navigate('/dashboard')}>Back to dashboard</Button>;

  // Configuration error (missing public Supabase settings)
  if (connectionState === 'CONFIG') {
    return frame(
      <div className="arena-center">
        <Settings size={40} aria-hidden="true" />
        <h1>Live games are not set up</h1>
        <Alert variant="error" title="Missing configuration" className="arena-alert">
          The realtime service settings (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY) are not configured for this site. Tell the site administrator.
        </Alert>
        {goDashboard}
      </div>,
    );
  }

  if (connectionState === 'IDENTITY') { // lobby-identity
    const cu = authService.getCurrentUser();
    return frame(
      <div className="arena-center">
        <LobbyIdentity
          defaultName={defaultNickname({ fullName: cu?.name || cu?.full_name, email: username })}
          initialAvatar={defaultAvatar(username)}
          onSubmit={submitIdentity}
        />
      </div>,
    );
  }

  if (connectionState === 'NOT_FOUND') {
    return frame(
      <div className="arena-center">
        <EmptyState icon={SearchX} title="Room not found" description={`No active game uses PIN ${roomPin}. Check the PIN with your host, or the game may have ended.`} actionText="Back to dashboard" onAction={() => navigate('/dashboard')} />
      </div>,
    );
  }

  if (connectionState === 'KICKED') {
    return frame(
      <div className="arena-center">
        <XCircle size={40} aria-hidden="true" />
        <h1>You were removed from the game</h1>
        <p>The host removed you from this room. You can join another game from the dashboard.</p>
        {goDashboard}
      </div>,
    );
  }

  if (connectionState === 'ERROR' || connectionState === 'DISCONNECTED') {
    return frame(
      <div className="arena-center">
        <WifiOff size={40} aria-hidden="true" />
        <h1>{connectionState === 'ERROR' ? 'Could not join the game' : 'Connection lost'}</h1>
        <Alert variant="error" title="What happened" className="arena-alert">
          {errorMsg || 'We could not stay connected to the game server. Check your internet connection and try again.'}
        </Alert>
        <div className="arena-actions">
          <Button onClick={retryNow}>Retry</Button>
          <Button variant="secondary" onClick={() => navigate('/dashboard')}>Back to dashboard</Button>
        </div>
      </div>,
    );
  }

  // Connecting skeleton (first connect, or reconnect before we have room data)
  if (status === 'connecting' && gameState.questions.length === 0 && Object.keys(players).length === 0 && playerId === null) {
    return frame(
      <div className="arena-center" aria-busy="true">
        <h1>Joining room {roomPin}</h1>
        <p role="status">{connectionState === 'RECONNECTING' && retryInfo ? `Reconnecting (attempt ${retryInfo.attempt} of ${MAX_RETRIES})` : 'Connecting to the game'}</p>
        <div className="arena-skeleton">
          <Skeleton height={56} />
          <Skeleton height={56} />
          <Skeleton height={56} width="70%" />
        </div>
      </div>,
    );
  }

  const reconnectBanner = connectionState === 'RECONNECTING' ? (
    <Alert variant="warning" title="Connection lost" className="arena-alert">
      Reconnecting{retryInfo ? ` (attempt ${retryInfo.attempt} of ${MAX_RETRIES})` : ''}. Your score is safe.{' '}
      <Button size="sm" variant="secondary" onClick={retryNow}>Retry now</Button>
    </Alert>
  ) : null;

  /* Lobby */
  if (status === 'lobby' || status === 'connecting') {
    const names = Object.values(players);
    const myProfile = profiles[playerId] || {}; // lobby-identity
    const playerCount = names.length;
    const myName = displayName(username);
    return frame(
      <div className="arena-center">
        {reconnectBanner}
        <span className="arena-pulse" aria-hidden="true" />
        {isHost ? (
          <>
            <h1>Waiting for host to launch</h1>
            <p>Share this PIN so players can join.</p>
            <div className="arena-pin-big" aria-label={`Room PIN ${roomPin}`}>{roomPin}</div>
            <QrJoin pin={roomPin} />
          </>
        ) : (
          <>
            <h1>You&rsquo;re in</h1>
            <div className="arena-chip">{myProfile.avatar ? <AvatarBadge avatar={myProfile.avatar} size={32} /> : <Avatar name={username} size={32} />}<span>{myProfile.nickname || myName}</span></div>
            <p role="status">Waiting for host to launch. The game starts automatically.</p>
          </>
        )}
        <div className="arena-count" role="status"><Users size={20} aria-hidden="true" /> {playerCount} verified {playerCount === 1 ? 'player' : 'players'} in lobby</div>
        {playerCount > 0 && (
          <div className="arena-chips">
            {Object.entries(players).map(([pid, p]) => (
              <span className="arena-chip" key={pid}>{profiles[pid]?.avatar ? <AvatarBadge avatar={profiles[pid].avatar} size={28} /> : <Avatar name={p} size={28} />}<span>{displayName(p)}</span></span>
            ))}
          </div>
        )}
        {isHost && <TeamsPanel teamCount={teamCount} profiles={profiles} busy={hostBusy} onSetTeams={setTeamsAction} onMove={moveToTeam} />}
        {isHost && (
          <>
            {hostError && <Alert variant="error" className="arena-alert">{hostError}</Alert>}
            <Button id="start-arena-btn" size="lg" icon={<Zap />} onClick={hostStartGame} disabled={playerCount === 0 || hostBusy}>
              {playerCount === 0 ? 'Waiting for players' : 'Start Arena Competition'}
            </Button>
            {playerCount === 0 && (
              <p id="zero-players-warning">At least 1 verified player must join before you can start.</p>
            )}
          </>
        )}
      </div>,
    );
  }

  /* Final podium */
  if (status === 'completed') {
    const rest = leaderboard.slice(3);
    const mine = leaderboard.find((p) => (playerId && p.playerId === playerId) || (!playerId && p.username === username));
    const showConfetti = !reduceMotion && !isHost && myRank !== null && myRank <= 3;
    return frame(
      <div className="arena-center">
        {showConfetti && <Confetti />}
        {practiceOpen && <PracticeMode sessionId={practiceSessionId} onClose={() => setPracticeOpen(false)} />}
        <Trophy size={40} aria-hidden="true" />
        <h1>Game over</h1>
        <p role="status">
          {mine ? `You finished ${ordinal(myRank)} with ${mine.score} points.` : 'Final results are in.'}
        </p>
        {leaderboard.length === 0 ? (
          <p>No scores were recorded.</p>
        ) : (
          <>
            <Podium leaderboard={leaderboard} myId={playerId} myName={username} />
            <TeamBoard teamBoard={teamBoard} />
            {rest.length > 0 && (
              <section className="arena-board arena-results" aria-label="Full results">
                <h3>All players</h3>
                <ol>
                  {rest.map((p, i) => {
                    const me = (playerId && p.playerId === playerId) || (!playerId && p.username === username);
                    return (
                      <li key={p.playerId || i} className={`board-row${me ? ' is-me' : ''}`}>
                        <span className="rank">{i + 4}</span>
                        {p.avatar && <AvatarBadge avatar={p.avatar} size={24} />}
                        <span className="name" title={p.username}>{me ? 'You' : displayName(p.username)}</span>
                        <span className="pts">{p.score}</span>
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}
          </>
        )}
        {!isHost && mine && (
          <div className="arena-mine"><div className="arena-stat"><small>Action points earned</small><b>+{mine.actionPoints || 0}</b></div></div>
        )}
        <div className="arena-actions">
          {goDashboard}
          {!isHost && practiceSessionId && <Button variant="highlight" onClick={() => setPracticeOpen(true)}>Practice what you missed</Button>}
          {!isHost && <Button variant="secondary" onClick={() => navigate('/')}>Play again</Button>}
        </div>
      </div>,
    );
  }

  /* Question */
  const total = gameState.questions?.length || 0;
  const qn = gameState.currentQuestionIndex + 1;
  const revealed = !!answerFeedback;
  const timeUp = timeLeft === 0;
  const showSheet = !isHost && revealed;
  const rankDelta = rankStart !== null && myRank !== null ? rankStart - myRank : null;

  let hint = '';
  let hintLocked = false;
  if (isHost) hint = 'Players are answering. Options are visible to you only for reference.';
  else if (hasAnswered && !revealed) { hint = 'Answer locked. Waiting for the result.'; hintLocked = true; }
  else if (hasAnswered) { hint = 'Answer locked.'; hintLocked = true; }
  else if (timeUp) hint = "Time's up.";
  else if (qType === 'mcq' || qType === 'true_false') hint = 'Tap an answer, or press 1-4 or A-D.';
  else hint = QUESTION_TYPE_LABELS[qType] || 'Answer the question.';

  return frame(
    <>
      {reconnectBanner}
      <div className={`arena-play${showSheet ? ' has-sheet' : ''}`}>
        <div style={{ minWidth: 0 }}>
          <div className="arena-hud">
            <div className="arena-progress">
              <span className="arena-qn">Question {qn} of {total || '?'}</span>
              <ProgressBar value={qn} max={Math.max(total, 1)} label="Question progress" />
            </div>
            <TimerRing seconds={timeLeft} total={questionSeconds} size={64} />
          </div>

          {!isHost && (
            <div className="arena-stats" aria-live="polite">
              <div className="arena-stat"><small>Score</small><b>{score}</b></div>
              <div className="arena-stat"><small>Streak</small><b><Flame aria-hidden="true" />{streak}</b></div>
              <div className="arena-stat"><small>Action points</small><b><Zap aria-hidden="true" />{ap}</b></div>
              {myRank !== null && <div className="arena-stat"><small>Rank</small><b>{ordinal(myRank)}</b></div>}
            </div>
          )}

          {streakMessage && <div className="arena-streak" role="status">{streakMessage}</div>}

          <div className="arena-question">
            {currentQuestion?.difficulty_tier && <div className="arena-tier">{currentQuestion.difficulty_tier}</div>}
            {isHost && currentQuestion && <div className="arena-type">{QUESTION_TYPE_LABELS[qType] || qType}</div>}
            <h2>{currentQuestion?.question_text || 'Loading question'}</h2>
            {currentQuestion?.image_url && <img src={currentQuestion.image_url} alt="Question illustration" />}
          </div>

          <AnswerInput
            question={currentQuestion}
            resetKey={gameState.currentQuestionIndex}
            disabled={isHost || timeUp}
            answered={hasAnswered}
            feedback={answerFeedback}
            submitted={selectedOption}
            onSubmit={submitAnswer}
          />

          <div className={`arena-hint${hintLocked ? ' is-locked' : ''}`} role="status" aria-live="polite">{hint}</div>
          {submitError && <Alert variant="error" className="arena-alert">{submitError}</Alert>}

          {isHost && (
            <div className="arena-host">
              <h3>Host control console</h3>
              {hostError && <Alert variant="error" className="arena-alert">{hostError}</Alert>}
              <div className="row">
                {isLastQuestion ? (
                  <Button variant="danger" onClick={hostEndGame} disabled={timeLeft > 0 || hostBusy}>End game</Button>
                ) : (
                  <>
                    <Button icon={<ArrowRight />} onClick={hostNextQuestion} disabled={timeLeft > 0 || hostBusy}>Next question</Button>
                    <Button variant="danger" onClick={hostEndGame} disabled={hostBusy}>End game early</Button>
                  </>
                )}
              </div>
              {timeLeft > 0 && <p className="arena-hint"><Clock size={14} aria-hidden="true" /> Wait for the timer to finish before moving on.</p>}
            </div>
          )}
        </div>

        <Leaderboard leaderboard={leaderboard} myId={playerId} myName={username} />
        <TeamBoard teamBoard={teamBoard} />
      </div>

      {showSheet && (
        <div className={`arena-sheet ${answerFeedback.timedOut ? 'is-timeout' : answerFeedback.isCorrect ? 'is-correct' : 'is-wrong'}`} role="status" aria-live="assertive">
          <div className="arena-sheet-inner">
            {answerFeedback.isCorrect ? <CheckCircle2 className="big" aria-hidden="true" /> : <XCircle className="big" aria-hidden="true" />}
            <div>
              <h3>{answerFeedback.timedOut ? "Time's up" : answerFeedback.isCorrect ? 'Correct' : 'Not quite'}</h3>
              <p>
                {myRank !== null ? `You are ${ordinal(myRank)}` : 'Waiting for rankings'}
                {rankDelta !== null && rankDelta !== 0 ? ` (${rankDelta > 0 ? `up ${rankDelta}` : `down ${Math.abs(rankDelta)}`})` : ''}
                {streak >= 2 ? `, ${streak} in a row` : ''}
              </p>
            </div>
            <span className="pts">+{answerFeedback.pointsAwarded}</span>
          </div>
        </div>
      )}

      <Modal open={isObscured && !isHost && status === 'active'} onClose={undefined} dismissOnBackdrop={false} title="You left the quiz" size="sm"
        footer={<Button onClick={resetObscured}>I am back, resume quiz</Button>}>
        <p>You switched tabs, minimized the window, or used a restricted shortcut. This event was logged for your host.</p>
      </Modal>
    </>,
  );
}

export default Arena;
