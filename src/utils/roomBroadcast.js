import { supabase } from '../config/supabase.js';
import { signRoomMessage } from './broadcastSigning.js';

// Broadcast via Supabase Realtime from the server (REST broadcast).
// Realtime fan-out is best-effort: a broadcast failure must never fail the
// request (game state is already committed in Redis), and the channel is always
// released so serverless instances do not leak sockets/listeners.
// Every message is signed (see broadcastSigning.js): browsers ignore anything
// on the channel that the server did not sign, so players cannot fake events.
export async function broadcastToRoom(roomPin, event, data) {
  let channel;
  try {
    channel = supabase.channel(`room:${roomPin}`);
    await Promise.race([
      channel.send({ type: 'broadcast', event, payload: signRoomMessage(roomPin, event, data) }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('broadcast timeout')), 4000)),
    ]);
  } catch (e) {
    console.warn(`[Broadcast] ${event} for room ${roomPin} failed: ${e.message}`);
  } finally {
    if (channel) supabase.removeChannel(channel).catch(() => {});
  }
}
