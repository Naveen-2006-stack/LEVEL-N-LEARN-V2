import React from 'react';
import { Wifi, WifiOff, RefreshCw } from 'lucide-react';

/**
 * ConnectionIndicator: real-time connection state.
 * States: CONNECTED | CONNECTING | DISCONNECTED | ERROR
 * Always has a text label (visually hidden on narrow screens) and a distinct icon shape.
 */
export function ConnectionIndicator({ status = 'CONNECTED', label = null }) {
  const isConnected = status === 'CONNECTED';
  const isConnecting = status === 'CONNECTING';
  const text = label || (isConnected ? 'Live' : isConnecting ? 'Connecting' : 'Offline');
  const tone = isConnected ? 'success' : isConnecting ? 'warning' : 'danger';
  const Icon = isConnected ? Wifi : isConnecting ? RefreshCw : WifiOff;

  return (
    <div className={`connection-indicator tone-${tone}`} role="status" title={text}>
      <Icon aria-hidden="true" className={isConnecting ? 'animate-spin' : undefined} />
      <span className="connection-label">{text}</span>
    </div>
  );
}

export default ConnectionIndicator;
