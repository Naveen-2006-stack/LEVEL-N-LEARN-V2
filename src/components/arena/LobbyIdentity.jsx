import React, { useState } from 'react';
import { Button, TextInput } from '../common/UIComponents.jsx';
import { AVATARS, NICKNAME_MAX, validateNickname } from '../../shared/avatars.js';
import '../../styles/pages/lobby-identity.css';

/** Emoji avatar chip. */
export function AvatarBadge({ avatar, size = 32, teamColor }) {
  const a = AVATARS.find((x) => x.id === avatar);
  return (
    <span className="id-avatar" style={{ '--size': `${size}px`, ...(teamColor ? { '--team': teamColor } : {}) }} aria-hidden="true">
      {a ? a.emoji : '\u{1F642}'}
    </span>
  );
}

/** Nickname + avatar picker shown before a player joins a room. */
export default function LobbyIdentity({ defaultName = '', initialAvatar = 'fox', busy = false, onSubmit }) {
  const [nickname, setNickname] = useState(defaultName);
  const [avatar, setAvatar] = useState(initialAvatar);
  const [error, setError] = useState('');

  const submit = (e) => {
    e.preventDefault();
    const v = validateNickname(nickname);
    if (!v.ok) { setError(v.error); return; }
    setError('');
    onSubmit({ nickname: v.value, avatar });
  };

  return (
    <form className="id-form" onSubmit={submit} noValidate>
      <h1>Pick your look</h1>
      <p>This is what everyone sees on the leaderboard. Your email stays private.</p>
      <TextInput
        label="Nickname"
        value={nickname}
        maxLength={NICKNAME_MAX}
        autoComplete="off"
        autoFocus
        error={error}
        hint={`2 to ${NICKNAME_MAX} characters`}
        onChange={(e) => setNickname(e.target.value)}
      />
      <fieldset className="id-avatars">
        <legend>Avatar</legend>
        <div className="id-avatar-grid" role="radiogroup" aria-label="Avatar">
          {AVATARS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={avatar === a.id}
              aria-label={a.label}
              className={`id-avatar-option${avatar === a.id ? ' is-selected' : ''}`}
              onClick={() => setAvatar(a.id)}
            >
              <AvatarBadge avatar={a.id} size={40} />
            </button>
          ))}
        </div>
      </fieldset>
      <Button type="submit" size="lg" loading={busy}>Join game</Button>
    </form>
  );
}
