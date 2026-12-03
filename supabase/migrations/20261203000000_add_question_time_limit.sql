-- Per-question time limits.
--
-- Adds questions.time_limit_seconds. Existing rows get 20, which is the
-- fixed round length the game engine used before this column existed, so
-- live behaviour for old quizzes does not change. Additive only: no data is
-- rewritten or dropped, and table access stays service_role-only (RLS on,
-- no policies), as set by 20261201000000_lock_down_public_tables.sql.

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS time_limit_seconds INT NOT NULL DEFAULT 20;

ALTER TABLE public.questions
  DROP CONSTRAINT IF EXISTS questions_time_limit_seconds_range;

ALTER TABLE public.questions
  ADD CONSTRAINT questions_time_limit_seconds_range
  CHECK (time_limit_seconds BETWEEN 5 AND 300);
