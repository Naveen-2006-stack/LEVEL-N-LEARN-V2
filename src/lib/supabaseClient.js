import { createClient } from '@supabase/supabase-js';

/**
 * Single shared Supabase client for realtime channels.
 * Reads the public (publishable/anon) key from Vite env. No keys or project
 * URLs are hardcoded: when config is missing, `supabase` is null and callers
 * must show a configuration error.
 */
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabaseConfigured = Boolean(url && key);

export const supabase = supabaseConfigured
  ? createClient(url, key, { realtime: { params: { eventsPerSecond: 10 } } })
  : null;

export default supabase;
