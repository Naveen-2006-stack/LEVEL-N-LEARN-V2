import React from 'react';
import { Volume2, VolumeX, Music } from 'lucide-react';
import { Button } from '../common/UIComponents.jsx';

/**
 * Sound controls for the Arena top bar.
 *  - host: "Sound for everyone" room toggle (broadcast by the server) + local mute
 *  - player: local mute button, shown only while the host has sound on
 */
export function SoundControls({ isHost, roomEnabled, onToggleRoom, busy, muted, onToggleMute }) {
  return (
    <span className="sound-controls">
      {isHost && (
        <Button
          size="sm"
          variant={roomEnabled ? 'primary' : 'secondary'}
          icon={<Music />}
          aria-pressed={roomEnabled}
          onClick={onToggleRoom}
          disabled={busy}
          id="sound-room-toggle"
        >
          Sound for everyone: {roomEnabled ? 'On' : 'Off'}
        </Button>
      )}
      {roomEnabled && (
        <Button
          size="sm"
          variant="secondary"
          icon={muted ? <VolumeX /> : <Volume2 />}
          aria-pressed={muted}
          onClick={onToggleMute}
          id="sound-mute-toggle"
        >
          {muted ? 'Unmute' : 'Mute'}
        </Button>
      )}
    </span>
  );
}

export default SoundControls;
