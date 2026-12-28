-- Read-only regression checks. Run against the connected database.
-- Every result must be true.
SELECT
  (SELECT relrowsecurity FROM pg_class
   WHERE oid = 'public.site_settings'::regclass) AS row_protection_enabled,
  NOT has_table_privilege('anon', 'public.site_settings', 'SELECT')
    AS anonymous_reads_denied,
  has_table_privilege('authenticated', 'public.site_settings', 'SELECT')
    AS signed_in_reads_reach_row_protection,
  (SELECT count(*) = 1 FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'site_settings')
    AS no_extra_access_rules,
  EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'site_settings'
      AND cmd = 'ALL' AND roles = ARRAY['authenticated']::name[]
      AND qual = 'has_role(auth.uid(), ''admin''::app_role)'
      AND with_check = 'has_role(auth.uid(), ''admin''::app_role)'
  ) AS administrators_only_for_reads_and_writes;