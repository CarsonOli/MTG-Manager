BEGIN;

-- The Render API uses a direct database connection. Browser roles need no access.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.decklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.color_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archetypes ENABLE ROW LEVEL SECURITY;
ALTER VIEW public.deck_individual_colors SET (security_invoker = true);
REVOKE ALL ON TABLE public.users, public.decks, public.decklists,
    public.color_identities, public.archetypes, public.deck_individual_colors
    FROM PUBLIC, anon, authenticated;

-- One database-backed counter for every API replica and restart.
CREATE SCHEMA IF NOT EXISTS mtg_private;
REVOKE ALL ON SCHEMA mtg_private FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS mtg_private.scan_budget (
    day date PRIMARY KEY,
    requests integer NOT NULL CHECK (requests > 0)
);
ALTER TABLE mtg_private.scan_budget ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mtg_private.scan_budget FROM PUBLIC, anon, authenticated;

COMMIT;
