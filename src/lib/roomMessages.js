/**
 * Checks live-room messages before the arena acts on them.
 *
 * Anyone holding the public Supabase key can send a message on a room's
 * Realtime channel, so the server signs every real message (ECDSA P-256, see
 * src/utils/broadcastSigning.js). This verifier only passes on messages that:
 *   - carry a valid server signature for this room's PIN,
 *   - were sent after this browser joined (old messages cannot be replayed),
 *   - have not been seen before (no duplicates).
 * Messages are handled one at a time, in the order they arrived.
 */
const ENVELOPE_VERSION = 1;
const REPLAY_SLACK_MS = 5000; // allows for small clock differences between server instances
const MAX_SEEN = 1000;

const b64urlToBytes = (s) => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
// Web Crypto exists only on https (and localhost). Plain-http LAN testing cannot verify.
const canVerify = Boolean(subtle);

export function createRoomMessageVerifier(roomPin) {
  const pin = String(roomPin);
  let keyPromise = null;
  let keyId = null;
  let since = Infinity; // nothing is accepted until the join reply arrives
  const seen = new Set();
  let queue = Promise.resolve();

  async function check(envelope) {
    if (!envelope || typeof envelope !== 'object') return null;
    const { v, event, ts, n, p, s } = envelope;
    if (v !== ENVELOPE_VERSION || envelope.pin !== pin) return null;
    if (typeof event !== 'string' || typeof p !== 'string' || typeof n !== 'string' || typeof s !== 'string') return null;
    if (!Number.isFinite(ts) || ts < since) return null;
    if (seen.has(n)) return null;

    if (canVerify) {
      if (!keyPromise) return null;
      const key = await keyPromise.catch(() => null);
      if (!key) return null;
      const signed = new TextEncoder().encode(`${v}|${envelope.pin}|${event}|${ts}|${n}|${p}`);
      let ok = false;
      try {
        ok = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64urlToBytes(s), signed);
      } catch { ok = false; }
      if (!ok) return null;
    } else if (typeof window !== 'undefined' && window.isSecureContext) {
      return null; // a secure page must always be able to verify
    }

    seen.add(n);
    if (seen.size > MAX_SEEN) seen.delete(seen.values().next().value);
    let payload;
    try { payload = JSON.parse(p); } catch { return null; }
    return { event, payload };
  }

  return {
    /** Call with the join reply's data ({ broadcastKey, serverTime }). */
    setJoinInfo(data) {
      const jwk = data?.broadcastKey;
      if (jwk && canVerify) {
        const id = `${jwk.x}.${jwk.y}`;
        if (id !== keyId) {
          keyId = id;
          keyPromise = subtle.importKey(
            'jwk',
            { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true },
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['verify']
          );
          keyPromise.catch(() => {});
        }
      }
      if (Number.isFinite(data?.serverTime)) {
        // Each (re)join moves the window forward: anything older is a replay.
        since = data.serverTime - REPLAY_SLACK_MS;
      }
    },

    /** Feed a raw Supabase broadcast; deliver({ event, payload }) runs only for genuine messages. */
    handle(message, deliver) {
      queue = queue
        .then(() => check(message?.payload))
        .then((ok) => { if (ok) deliver(ok); })
        .catch(() => {});
      return queue;
    },
  };
}
