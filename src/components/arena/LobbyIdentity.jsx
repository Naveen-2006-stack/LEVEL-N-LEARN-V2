import React, { useState } from 'react';
import { Button, TextInput } from '../common/UIComponents.jsx';
import { AVATARS, NICKNAME_MAX, NICKNAME_MIN, validateNickname } from '../../shared/avatars.js';
import { useT } from '../../i18n/index.jsx';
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
  const t = useT();
  const [nickname, setNickname] = useState(defaultName);
  const [avatar, setAvatar] = useState(initialAvatar);
  const [error, setError] = useState('');

  const submit = (e) => {
    e.preventDefault();
    const v = validateNickname(nickname);
    if (!v.ok) {
      const range = { min: NICKNAME_MIN, max: NICKNAME_MAX };
      setError(v.value.length < NICKNAME_MIN ? t('arena.identity.errLen', range) : t('arena.identity.errWord'));
      return;
    }
    setError('');
    onSubmit({ nickname: v.value, avatar });
  };

  return (
    <form className="id-form" onSubmit={submit} noValidate>
      <h1>{t('arena.identity.title')}</h1>
      <p>{t('arena.identity.text')}</p>
      <TextInput
        label={t('arena.identity.nickname')}
        value={nickname}
        maxLength={NICKNAME_MAX}
        autoComplete="off"
        autoFocus
        error={error}
        hint={t('arena.identity.hint', { min: NICKNAME_MIN, max: NICKNAME_MAX })}
        onChange={(e) => setNickname(e.target.value)}
      />
      <fieldset className="id-avatars">
        <legend>{t('arena.identity.avatar')}</legend>
        <div className="id-avatar-grid" role="radiogroup" aria-label={t('arena.identity.avatar')}>
          {AVATARS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={avatar === a.id}
              aria-label={t(`avatar.${a.id}`)}
              className={`id-avatar-option${avatar === a.id ? ' is-selected' : ''}`}
              onClick={() => setAvatar(a.id)}
            >
              <AvatarBadge avatar={a.id} size={40} />
            </button>
          ))}
        </div>
      </fieldset>
      <Button type="submit" size="lg" loading={busy}>{t('arena.identity.join')}</Button>
    </form>
  );
}
