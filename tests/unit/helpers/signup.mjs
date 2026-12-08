// Test doubles for the emailed sign-up code: an in-memory store for pending
// sign-ups and an email stub that records each code instead of sending it.
import emailService from '../../../src/services/emailService.js';
import { setSignupStoreForTests } from '../../../src/services/signupVerificationService.js';

export function installSignupDoubles() {
  const data = new Map(); // key -> { value, exp }
  const live = (k) => { const e = data.get(k); if (e && e.exp && e.exp < Date.now()) { data.delete(k); return null; } return e || null; };
  setSignupStoreForTests({
    async set(key, value, ...args) {
      const flags = args.map((a) => String(a).toUpperCase());
      if (flags.includes('NX') && live(key)) return null;
      const ex = flags.indexOf('EX');
      data.set(key, { value: String(value), exp: ex !== -1 ? Date.now() + Number(args[ex + 1]) * 1000 : 0 });
      return 'OK';
    },
    async get(key) { return live(key)?.value ?? null; },
    async del(key) { return data.delete(key) ? 1 : 0; },
    async ttl(key) { const e = live(key); return e ? (e.exp ? Math.ceil((e.exp - Date.now()) / 1000) : -1) : -2; },
  });
  const codes = new Map();
  emailService.sendSignupCodeEmail = async ({ to, code }) => { codes.set(to, code); return { success: true, deliveryMode: 'test' }; };
  return {
    codeFor: (email) => codes.get(email),
    /** Register then confirm with the emailed code. post(path, body) -> { status, json|body } */
    async registerAndVerify(post, body) {
      const start = await post('/api/auth/srmist-register', body);
      if (start.status !== 202) return start;
      const res = start.json || start.body;
      const email = res.data.email;
      return post('/api/auth/verify-signup', { signupId: res.data.signupId, email, code: codes.get(email) });
    },
    clearCooldowns() { for (const k of [...data.keys()]) if (k.startsWith('signup:cooldown:')) data.delete(k); },
  };
}
