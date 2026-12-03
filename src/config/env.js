import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

const csv = (v) => (v || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv,
  isProd,
  isVercel: !!process.env.VERCEL,
  logLevel: process.env.LOG_LEVEL || (isProd ? 'warn' : 'info'),
  trustProxy: process.env.TRUST_PROXY ? process.env.TRUST_PROXY === 'true' : !!process.env.VERCEL,

  appUrl: (process.env.APP_URL || '').replace(/\/+$/, ''),
  allowedOrigins: [
    ...csv(process.env.APP_URL),
    ...csv(process.env.ALLOWED_ORIGINS),
  ],

  jwtSecret: process.env.JWT_SECRET || '',

  supabase: {
    url: process.env.SUPABASE_URL || 'https://placeholder.supabase.co',
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || 'placeholder-key',
  },

  redis: {
    url: process.env.REDIS_URL || undefined,
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD || undefined,
  },

  llm: {
    groqApiKey: process.env.GROQ_API_KEY || '',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    grokApiKey: process.env.GROK_API_KEY || '',
  },
};

/**
 * Fail loudly at startup in production instead of silently running with
 * insecure defaults (derived/guessable signing secret, placeholder DB).
 */
if (isProd) {
  const missing = [];
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) missing.push('JWT_SECRET (min 32 chars)');
  if (!process.env.SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (missing.length) {
    throw new Error(`[Config] Missing required production environment variables: ${missing.join(', ')}`);
  }
}
