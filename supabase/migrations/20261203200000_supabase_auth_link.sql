-- Move LevelNLearn sign-in to Supabase Auth without locking anyone out.
--
-- Supabase Auth cannot import our PBKDF2-SHA512 hashes, so accounts move over
-- one at a time: the next time someone signs in with their old password (or
-- resets it), the server creates their auth.users account with that password
-- and links it here. Roles stay in public.users only.
--
-- Additive only: no rows are changed or deleted by this migration.

alter table public.users
  add column if not exists auth_user_id uuid unique
    references auth.users (id) on delete set null;

-- Password check against Supabase Auth's own bcrypt hash. Done in the database
-- (not via GoTrue's /token endpoint) because every sign-in reaches Supabase from
-- the app server's IP, and GoTrue rate-limits sign-ins per IP.
create or replace function public.auth_check_password(p_user_id uuid, p_password text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select u.encrypted_password = extensions.crypt(p_password, u.encrypted_password)
    from auth.users u
    where u.id = p_user_id
      and u.deleted_at is null
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until < now())
      and u.encrypted_password like '$2%'
  ), false);
$$;

-- Finds an existing auth.users row for an email (used when linking accounts).
create or replace function public.auth_user_by_email(p_email text)
returns table (id uuid, app_user_id text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.raw_app_meta_data ->> 'app_user_id'
  from auth.users u
  where lower(u.email) = lower(p_email)
    and u.is_sso_user = false
  order by u.created_at
  limit 1;
$$;

-- Only the server (service_role) may call these.
revoke all on function public.auth_check_password(uuid, text) from public, anon, authenticated;
revoke all on function public.auth_user_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_check_password(uuid, text) to service_role;
grant execute on function public.auth_user_by_email(text) to service_role;
