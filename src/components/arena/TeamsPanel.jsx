import React from 'react';
import { Button } from '../common/UIComponents.jsx';
import { TEAMS, TEAM_MIN, TEAM_MAX } from '../../shared/avatars.js';
import { AvatarBadge } from './LobbyIdentity.jsx';
import { useT } from '../../i18n/index.jsx';
import '../../styles/pages/lobby-identity.css';

const teamColor = (id) => TEAMS.find((t) => t.id === id)?.color;

/** Host-only lobby controls: turn teams on/off, pick the count, move players. */
export function TeamsPanel({ teamCount, profiles, busy, onSetTeams, onMove }) {
  const t = useT();
  const entries = Object.entries(profiles || {});
  return (
    <section className="teams-panel" aria-label={t('arena.team.title')}>
      <h2>{t('arena.team.title')}</h2>
      <div className="teams-controls">
        {teamCount ? (
          <>
            <label htmlFor="team-count">{t('arena.team.count')}</label>
            <select id="team-count" className="select" value={teamCount} disabled={busy} onChange={(e) => onSetTeams(Number(e.target.value))}>
              {Array.from({ length: TEAM_MAX - TEAM_MIN + 1 }, (_, i) => i + TEAM_MIN).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSetTeams(0)}>{t('arena.team.off')}</Button>
          </>
        ) : (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSetTeams(2)}>{t('arena.team.on')}</Button>
        )}
      </div>
      {teamCount > 0 && (
        <ul className="teams-roster">
          {entries.map(([pid, p]) => (
            <li key={pid} style={{ '--team': teamColor(p.team) }}>
              <AvatarBadge avatar={p.avatar} size={28} teamColor={teamColor(p.team)} />
              <span className="teams-name">{p.nickname}</span>
              <select
                className="select"
                aria-label={t('arena.team.for', { name: p.nickname })}
                value={p.team || ''}
                disabled={busy}
                onChange={(e) => onMove(pid, e.target.value)}
              >
                {TEAMS.slice(0, teamCount).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Team leaderboard: average score per team (fair for unequal sizes). */
export function TeamBoard({ teamBoard }) {
  const t = useT();
  if (!teamBoard || teamBoard.length === 0) return null;
  return (
    <section className="team-board" aria-label={t('arena.team.board')}>
      <h3>{t('arena.team.boardTitle')}</h3>
      <ol>
        {teamBoard.map((t, i) => (
          <li key={t.id} style={{ '--team': t.color }}>
            <span className="rank">{i + 1}</span>
            <span className="team-swatch" aria-hidden="true" />
            <span className="name">{t.name} <small>({t.members})</small></span>
            <span className="pts">{t.averageScore}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
