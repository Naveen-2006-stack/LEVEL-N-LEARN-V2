import crypto from 'crypto';
import { hmacSeed } from './cryptoUtils.js';

/**
 * Signed live-room messages.
 *
 * Rooms use Supabase Realtime broadcast channels, and the browser holds the
 * public anon key, so anyone can send a message on `room:<PIN>`. To stop a
 * player from faking host events (game over, next question, leaderboard),
 * the server signs every message with an ECDSA P-256 key and the browser
 * drops any message whose signature does not check out.
 *
 * The private key is derived from the server secret (JWT_SECRET), so every
 * serverless instance signs with the same key and nothing new has to be
 * configured. Only the public key is ever sent to browsers.
 */
export const ENVELOPE_VERSION = 1;

// P-256 group order: a private key must be in [1, n-1].
const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const b64url = (buf) => Buffer.from(buf).toString('base64url');

function deriveKeys() {
  for (let i = 0; i < 16; i++) {
    const d = Buffer.from(hmacSeed('realtime-broadcast-ecdsa-p256', String(i)), 'hex'); // 32 bytes
    const n = BigInt(`0x${d.toString('hex')}`);
    if (n === 0n || n >= P256_N) continue;
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(d);
    const pub = ecdh.getPublicKey(); // 0x04 || x || y
    const x = b64url(pub.subarray(1, 33));
    const y = b64url(pub.subarray(33, 65));
    const privateKey = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64url(d), x, y }, format: 'jwk' });
    return { privateKey, publicJwk: { kty: 'EC', crv: 'P-256', x, y } };
  }
  throw new Error('Could not derive the broadcast signing key');
}

let keys = null;
const getKeys = () => (keys ||= deriveKeys());

/** Public key (JWK) browsers use to check room messages. */
export function broadcastPublicKey() {
  return getKeys().publicJwk;
}

/** The exact bytes that are signed (and that the browser verifies). */
export function envelopeSigningInput({ v, pin, event, ts, n, p }) {
  return `${v}|${pin}|${event}|${ts}|${n}|${p}`;
}

/**
 * Wraps a room message in a signed envelope:
 *   { v, pin, event, ts, n, p, s }
 * p is the JSON text of the payload (signed as-is, so key order cannot change
 * what was signed), n a random nonce, s a base64url ECDSA P-256 signature.
 */
export function signRoomMessage(roomPin, event, data) {
  const envelope = {
    v: ENVELOPE_VERSION,
    pin: String(roomPin),
    event: String(event),
    ts: Date.now(),
    n: crypto.randomBytes(12).toString('base64url'),
    p: JSON.stringify(data === undefined ? null : data),
  };
  const sig = crypto.sign('sha256', Buffer.from(envelopeSigningInput(envelope)), {
    key: getKeys().privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return { ...envelope, s: b64url(sig) };
}

/** Server-side check (used by tests). */
export function verifyRoomMessage(envelope) {
  try {
    if (!envelope || envelope.v !== ENVELOPE_VERSION || typeof envelope.s !== 'string') return false;
    return crypto.verify(
      'sha256',
      Buffer.from(envelopeSigningInput(envelope)),
      { key: crypto.createPublicKey({ key: broadcastPublicKey(), format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
      Buffer.from(envelope.s, 'base64url')
    );
  } catch {
    return false;
  }
}
