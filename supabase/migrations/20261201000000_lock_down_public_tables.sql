-- Lock down public tables so only the backend (service_role) can touch them.
--
-- Every table read/write in this app goes through the Fastify server with the
-- service_role key (src/config/supabase.js), which bypasses RLS. The browser
-- only uses the anon key for Supabase Auth and Realtime broadcast channels.
-- The previous "USING (true)" policies let anyone holding the public anon key
-- read password hashes and reset tokens, promote themselves to super_admin,
-- and delete quizzes directly through the Data API.

-- 1. Drop the permissive anon/authenticated policies.
DROP POLICY IF EXISTS "Allow select users" ON public.users;
DROP POLICY IF EXISTS "Allow insert users" ON public.users;
DROP POLICY IF EXISTS "Allow update users" ON public.users;

DROP POLICY IF EXISTS "Allow select reset tokens" ON public.password_reset_tokens;
DROP POLICY IF EXISTS "Allow insert reset tokens" ON public.password_reset_tokens;
DROP POLICY IF EXISTS "Allow update reset tokens" ON public.password_reset_tokens;

DROP POLICY IF EXISTS "Allow select quizzes" ON public.quizzes;
DROP POLICY IF EXISTS "Allow insert quizzes" ON public.quizzes;
DROP POLICY IF EXISTS "Allow update quizzes" ON public.quizzes;
DROP POLICY IF EXISTS "Allow delete quizzes" ON public.quizzes;

DROP POLICY IF EXISTS "Allow select questions" ON public.questions;
DROP POLICY IF EXISTS "Allow insert questions" ON public.questions;
DROP POLICY IF EXISTS "Allow update questions" ON public.questions;
DROP POLICY IF EXISTS "Allow delete questions" ON public.questions;

DROP POLICY IF EXISTS "Allow select game_sessions" ON public.game_sessions;
DROP POLICY IF EXISTS "Allow insert game_sessions" ON public.game_sessions;
DROP POLICY IF EXISTS "Allow update game_sessions" ON public.game_sessions;

DROP POLICY IF EXISTS "Allow select session_results" ON public.session_results;
DROP POLICY IF EXISTS "Allow insert session_results" ON public.session_results;
DROP POLICY IF EXISTS "Allow update session_results" ON public.session_results;

-- 2. RLS on for every table (feedback was fully exposed).
ALTER TABLE public.users                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_sessions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_results       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback              ENABLE ROW LEVEL SECURITY;

-- 3. Defense in depth: browser roles get no table privileges at all.
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

GRANT ALL ON ALL TABLES    IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 4. Performance advisor: cover the game_sessions.quiz_id foreign key.
CREATE INDEX IF NOT EXISTS idx_game_sessions_quiz ON public.game_sessions(quiz_id);
