-- Feature ideas: quiz tags/course, sharing, reports, homework, lobby identity.
-- Additive only. Every table stays service_role-only (RLS on, no policies), like lock_down_public_tables.

-- Question types and per-question tags need no columns: they live in the existing
-- questions.options JSONB envelope (see src/shared/questionTypes.js).

-- Quiz tags and course (class leaderboard, question bank search)
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.quizzes ADD COLUMN IF NOT EXISTS course text;
CREATE INDEX IF NOT EXISTS idx_quizzes_tags ON public.quizzes USING gin (tags);
CREATE INDEX IF NOT EXISTS idx_quizzes_course ON public.quizzes(course);

-- Co-hosts / sharing with other faculty
CREATE TABLE IF NOT EXISTS public.quiz_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'cohost' CHECK (role IN ('cohost','viewer')),
  shared_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (quiz_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_quiz_shares_user ON public.quiz_shares(user_id);

-- Lobby identity and teams on results
ALTER TABLE public.session_results ADD COLUMN IF NOT EXISTS nickname text;
ALTER TABLE public.session_results ADD COLUMN IF NOT EXISTS avatar text;
ALTER TABLE public.session_results ADD COLUMN IF NOT EXISTS team text;
ALTER TABLE public.session_results ADD COLUMN IF NOT EXISTS correct_count int;
ALTER TABLE public.game_sessions ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Per-answer log for session reports and practice mode
CREATE TABLE IF NOT EXISTS public.session_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  player_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  question_index int NOT NULL,
  question_id uuid,
  answer jsonb,
  is_correct boolean NOT NULL DEFAULT false,
  response_time_ms int,
  points int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, player_id, question_index)
);
CREATE INDEX IF NOT EXISTS idx_session_answers_session ON public.session_answers(session_id);
CREATE INDEX IF NOT EXISTS idx_session_answers_player ON public.session_answers(player_id);

-- Self-paced homework
CREATE TABLE IF NOT EXISTS public.assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  host_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  title text,
  due_at timestamptz,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assignments_host ON public.assignments(host_id);
CREATE TABLE IF NOT EXISTS public.assignment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  score int NOT NULL DEFAULT 0,
  correct_count int NOT NULL DEFAULT 0,
  total int NOT NULL DEFAULT 0,
  answers jsonb NOT NULL DEFAULT '[]'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (assignment_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_assignment_attempts_player ON public.assignment_attempts(player_id);

-- Lock new tables to service_role, matching 20261201000000_lock_down_public_tables.sql
ALTER TABLE public.quiz_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignment_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quiz_shares, public.session_answers, public.assignments, public.assignment_attempts FROM anon, authenticated;
GRANT ALL ON public.quiz_shares, public.session_answers, public.assignments, public.assignment_attempts TO service_role;
