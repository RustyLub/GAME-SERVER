-- Assign permanent, sequential public Rusty.Lub player IDs.
-- Preserve already-issued IDs so re-running this migration cannot renumber players.
CREATE SEQUENCE IF NOT EXISTS public.app_user_public_id_seq;

WITH current_max AS (
  SELECT COALESCE(MAX(substring(public_id FROM 4)::bigint), 0) AS max_id
  FROM public.app_users
  WHERE public_id ~ '^RL-[0-9]{6,}$'
),
legacy_users AS (
  SELECT id, row_number() OVER (ORDER BY created_at, id) AS ordinal
  FROM public.app_users
  WHERE public_id IS NULL OR public_id !~ '^RL-[0-9]{6,}$'
)
UPDATE public.app_users AS users
SET public_id = 'RL-' || lpad((current_max.max_id + legacy_users.ordinal)::text, 6, '0'),
    updated_at = now()
FROM legacy_users, current_max
WHERE users.id = legacy_users.id;

SELECT setval(
  'public.app_user_public_id_seq',
  COALESCE((SELECT MAX(substring(public_id FROM 4)::bigint)
    FROM public.app_users WHERE public_id ~ '^RL-[0-9]{6,}$'), 0) + 1,
  false
);

CREATE OR REPLACE FUNCTION public.next_app_user_public_id()
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = public
AS $$
  SELECT 'RL-' || lpad(nextval('public.app_user_public_id_seq')::text, 6, '0');
$$;

REVOKE ALL ON FUNCTION public.next_app_user_public_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_app_user_public_id() TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.app_user_public_id_seq TO service_role;
