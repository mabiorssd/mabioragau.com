DROP POLICY "Site settings viewable by everyone" ON public.site_settings;
REVOKE SELECT ON TABLE public.site_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.site_settings TO authenticated;
GRANT ALL ON TABLE public.site_settings TO service_role;