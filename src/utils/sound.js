/**
 * Tiny Web Audio sound kit (no audio files). Everything is synthesised.
 *
 * Rules:
 *  - Nothing plays before a user gesture: the AudioContext is only created/resumed
 *    from unlockAudio(), which callers invoke from a click/keypress handler.
 *  - Per-device mute lives in localStorage (try/catch wrapped) and always wins.
 *  - The host's "Sound for everyone" room setting is applied with setRoomEnabled();
 *    sound is audible only when roomEnabled && !muted && unlocked.
 *
 * API: unlockAudio, isMuted, setMuted, setRoomEnabled, isAudible, subscribe,
 *      startLobbyLoop, stopLobbyLoop, tick, correct, wrong, fanfare, stopAll
 */
const MUTE_KEY = 'lnl_sound_muted';

let ctx = null;
let master = null;
let roomEnabled = false;
let unlocked = false;
let muted = null; // lazily read
let loopTimer = null;
let loopStep = 0;
const listeners = new Set();

const emit = () => listeners.forEach((fn) => { try { fn(); } catch { /* listener error */ } });

export function isMuted() {
  if (muted === null) {
    try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { muted = false; }
  }
  return muted;
}

export function setMuted(value) {
  muted = !!value;
  try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* storage unavailable */ }
  if (muted) stopAll();
  emit();
}

export function setRoomEnabled(value) {
  roomEnabled = !!value;
  if (!roomEnabled) stopAll();
  emit();
}

export const isRoomEnabled = () => roomEnabled;
export const isUnlocked = () => unlocked;
export const isAudible = () => roomEnabled && !isMuted() && unlocked && !!ctx;

/** Subscribe to state changes (mute / room / unlock). Returns an unsubscribe fn. */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Call from a user gesture (click / keydown). Safe to call repeatedly. */
export function unlockAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!ctx) {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!unlocked) { unlocked = true; emit(); }
    return true;
  } catch {
    return false;
  }
}

function tone(freq, start, dur, { type = 'sine', gain = 0.2, slideTo = null } = {}) {
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

const play = (fn) => {
  if (!isAudible()) return;
  try { fn(); } catch { /* audio failure is never fatal */ }
};

/** Short tick for the last seconds of a countdown. */
export const tick = (urgent = false) => play(() => tone(urgent ? 1200 : 880, 0, 0.06, { type: 'square', gain: urgent ? 0.1 : 0.06 }));
export const correct = () => play(() => { tone(660, 0, 0.12, { gain: 0.2 }); tone(990, 0.1, 0.22, { gain: 0.2 }); });
export const wrong = () => play(() => tone(220, 0, 0.35, { type: 'sawtooth', gain: 0.12, slideTo: 140 }));
export const fanfare = () => play(() => {
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.14, 0.3, { type: 'triangle', gain: 0.22 }));
  tone(1046.5, 0.6, 0.9, { type: 'triangle', gain: 0.22 });
  tone(783.99, 0.6, 0.9, { type: 'sine', gain: 0.12 });
});

// Soft pentatonic arpeggio, one note per 450ms.
const LOOP_NOTES = [261.63, 329.63, 392.0, 440.0, 392.0, 329.63, 293.66, 329.63];
export function startLobbyLoop() {
  if (loopTimer || !isAudible()) return;
  loopTimer = setInterval(() => {
    if (!isAudible()) { stopLobbyLoop(); return; }
    play(() => tone(LOOP_NOTES[loopStep % LOOP_NOTES.length], 0, 0.7, { gain: 0.05 }));
    loopStep += 1;
  }, 450);
}
export function stopLobbyLoop() {
  if (loopTimer) { clearInterval(loopTimer); loopTimer = null; }
}

export function stopAll() {
  stopLobbyLoop();
}

export default { unlockAudio, isMuted, setMuted, setRoomEnabled, isAudible, subscribe, startLobbyLoop, stopLobbyLoop, tick, correct, wrong, fanfare, stopAll };
