import { useEffect, useRef, useState } from 'react';
import sound from '../utils/sound.js';

/**
 * Wires the Web Audio kit to the Arena state. Silent unless the host enabled
 * "Sound for everyone", this device is not muted, and the user has interacted.
 * Returns { muted, audible, unlocked, toggleMute, unlock }.
 */
export function useArenaSound({ roomEnabled, status, timeLeft, feedback, isHost }) {
  const [, force] = useState(0);
  const lastFeedback = useRef(null);
  const lastStatus = useRef(status);

  useEffect(() => sound.subscribe(() => force((n) => n + 1)), []);

  // Any real gesture unlocks audio (browsers block it before that).
  useEffect(() => {
    const unlock = () => sound.unlockAudio();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      sound.stopAll();
    };
  }, []);

  useEffect(() => { sound.setRoomEnabled(roomEnabled); }, [roomEnabled]);

  const audible = sound.isAudible();

  useEffect(() => {
    if (audible && (status === 'lobby' || status === 'connecting')) sound.startLobbyLoop();
    else sound.stopLobbyLoop();
    return () => sound.stopLobbyLoop();
  }, [audible, status]);

  useEffect(() => {
    if (status === 'active' && timeLeft > 0 && timeLeft <= 5) sound.tick(timeLeft <= 3);
  }, [status, timeLeft]);

  useEffect(() => {
    if (!feedback || isHost || lastFeedback.current === feedback) return;
    lastFeedback.current = feedback;
    if (feedback.isCorrect && !feedback.timedOut) sound.correct(); else sound.wrong();
  }, [feedback, isHost]);

  useEffect(() => {
    if (status === 'completed' && lastStatus.current !== 'completed') sound.fanfare();
    lastStatus.current = status;
  }, [status]);

  return {
    muted: sound.isMuted(),
    audible,
    unlocked: sound.isUnlocked(),
    toggleMute: () => { sound.unlockAudio(); sound.setMuted(!sound.isMuted()); },
    unlock: () => sound.unlockAudio(),
  };
}

export default useArenaSound;
