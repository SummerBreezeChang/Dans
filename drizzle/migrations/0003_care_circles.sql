-- Circles: one patient, one lead, their helpers. Everything already here becomes circle 'a'.
-- Only adds things, so the app that is live today keeps working after this runs.
CREATE TABLE IF NOT EXISTS public.care_circles (id text PRIMARY KEY, patient text NOT NULL, lead_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON public.care_circles FROM anon, authenticated;
GRANT ALL ON public.care_circles TO service_role;
ALTER TABLE public.care_circles ENABLE ROW LEVEL SECURITY;
INSERT INTO public.care_circles (id, patient, lead_id) VALUES ('a', 'Maya A', 'summer') ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.care_caregivers ADD COLUMN IF NOT EXISTS circle text NOT NULL DEFAULT 'a';
ALTER TABLE public.care_tasks ADD COLUMN IF NOT EXISTS circle text NOT NULL DEFAULT 'a';
ALTER TABLE public.care_activity ADD COLUMN IF NOT EXISTS circle text NOT NULL DEFAULT 'a';
