import { supabase } from '../config/supabase.js';

// Broadcast via Supabase Realtime from the server (REST broadcast).
// Realtime fan-out is best-effort: a broadcast failure must never fail the
// request (game state is already committed in Redis), and the channel is always
// released so serverless instances do not leak sockets/listeners.
export async function broadcastToRoom(roomPin, event, data) {
  let channel;
  try {
    channel = supabase.channel(`room:${roomPin}`);
    await Promise.race([
      channel.send({ type: 'broadcast', event, payload: data }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('broadcast timeout')), 4000)),
    ]);
  } catch (e) {
    console.warn(`[Broadcast] ${event} for room ${roomPin} failed: ${e.message}`);
  } finally {
    if (channel) supabase.removeChannel(channel).catch(() => {});
  }
}
