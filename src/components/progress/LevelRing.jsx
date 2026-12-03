import React from 'react';
import { Flame } from 'lucide-react';
import { ProgressBar } from '../common/UIComponents.jsx';

/** Circular level indicator showing progress through the current level. */
export function LevelRing({ level, xpIntoLevel, xpForNext, size = 132 }) {
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = xpForNext > 0 ? Math.min(1, xpIntoLevel / xpForNext) : 0;
  return (
    <div className="level-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="level-ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" />
        <circle
          className="level-ring-fill" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="level-ring-label">
        <span className="level-ring-cap">Level</span>
        <strong>{level}</strong>
      </div>
    </div>
  );
}

export function XpBar({ xpIntoLevel, xpForNext, level }) {
  return (
    <div className="xp-bar">
      <ProgressBar value={xpIntoLevel} max={xpForNext} label={`XP progress to level ${level + 1}`} />
      <p className="small">{xpIntoLevel} / {xpForNext} XP to level {level + 1}</p>
    </div>
  );
}

export function StreakFlame({ current, best, activeToday }) {
  return (
    <div className={`streak${current > 0 ? ' is-lit' : ''}`}>
      <Flame className="streak-flame" aria-hidden="true" />
      <div>
        <strong className="streak-num">{current}-day streak</strong>
        <p className="small">
          Best {best} {best === 1 ? 'day' : 'days'}.{' '}
          {activeToday ? 'You are on the board today.' : current > 0 ? 'Play today to keep it alive.' : 'Play a game to start one.'}
        </p>
      </div>
    </div>
  );
}
