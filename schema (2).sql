-- schema.sql
-- PostgreSQL schema for a Magic: The Gathering Commander deck tracker.
-- Assumption: colorless is stored as its own color identity, so the seed file contains 32 identities:
-- 31 non-empty subsets of W/U/B/R/G plus Colorless.

BEGIN;

DROP TABLE IF EXISTS decklists;
DROP TABLE IF EXISTS decks;
DROP TABLE IF EXISTS archetypes;
DROP TABLE IF EXISTS color_identities;
DROP TABLE IF EXISTS users;

CREATE TABLE users (
    user_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    username VARCHAR(60) NOT NULL UNIQUE,
    email VARCHAR(254) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    user_role VARCHAR(20) NOT NULL DEFAULT 'user',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT users_user_role_chk CHECK (user_role IN ('user', 'admin')),
    CONSTRAINT users_username_len_chk CHECK (char_length(username) >= 3)
);

CREATE TABLE color_identities (
    color_identity_id SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(5) NOT NULL UNIQUE,
    name VARCHAR(40) NOT NULL UNIQUE,
    white BOOLEAN NOT NULL DEFAULT FALSE,
    blue BOOLEAN NOT NULL DEFAULT FALSE,
    black BOOLEAN NOT NULL DEFAULT FALSE,
    red BOOLEAN NOT NULL DEFAULT FALSE,
    green BOOLEAN NOT NULL DEFAULT FALSE,
    color_count SMALLINT GENERATED ALWAYS AS (
        white::int + blue::int + black::int + red::int + green::int
    ) STORED,
    CONSTRAINT color_identities_code_chk CHECK (code ~ '^(C|[WUBRG]{1,5})$'),
    CONSTRAINT color_identities_color_count_chk CHECK (
        (code = 'C' AND white = FALSE AND blue = FALSE AND black = FALSE AND red = FALSE AND green = FALSE)
        OR
        (code <> 'C' AND (white::int + blue::int + black::int + red::int + green::int) >= 1)
    )
);

CREATE TABLE archetypes (
    archetype_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(80) NOT NULL UNIQUE,
    description TEXT
);

CREATE TABLE decks (
    deck_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    color_identity_id SMALLINT NOT NULL REFERENCES color_identities(color_identity_id),
    archetype_id BIGINT REFERENCES archetypes(archetype_id) ON DELETE SET NULL,
    deck_name VARCHAR(120) NOT NULL,
    commander VARCHAR(120) NOT NULL,
    command_zone_cards JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(command_zone_cards) = 'array'),
    companion VARCHAR(120),
    bracket SMALLINT NOT NULL,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT decks_bracket_chk CHECK (bracket BETWEEN 1 AND 5),
    CONSTRAINT decks_wins_nonnegative_chk CHECK (wins >= 0),
    CONSTRAINT decks_losses_nonnegative_chk CHECK (losses >= 0),
    CONSTRAINT decks_unique_user_deck_name UNIQUE (user_id, deck_name)
);

-- Deck metadata and game results have their own update path. A missing row is an empty list.
CREATE TABLE decklists (
    deck_id BIGINT PRIMARY KEY REFERENCES decks(deck_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    cards JSONB NOT NULL CHECK (jsonb_typeof(cards) = 'array')
);
-- Private lists are accessed through the owner-scoped ASP.NET API.
ALTER TABLE decklists ENABLE ROW LEVEL SECURITY;

CREATE INDEX idx_decks_user_id ON decks(user_id);
CREATE INDEX idx_decks_color_identity_id ON decks(color_identity_id);
CREATE INDEX idx_decks_archetype_id ON decks(archetype_id);
CREATE INDEX idx_decks_bracket ON decks(bracket);

-- Optional helper view: one row per deck color, useful for statistics like "most used color".
CREATE VIEW deck_individual_colors AS
SELECT d.deck_id, d.user_id, 'W' AS color_code, 'White' AS color_name
FROM decks d
JOIN color_identities ci ON ci.color_identity_id = d.color_identity_id
WHERE ci.white
UNION ALL
SELECT d.deck_id, d.user_id, 'U', 'Blue'
FROM decks d
JOIN color_identities ci ON ci.color_identity_id = d.color_identity_id
WHERE ci.blue
UNION ALL
SELECT d.deck_id, d.user_id, 'B', 'Black'
FROM decks d
JOIN color_identities ci ON ci.color_identity_id = d.color_identity_id
WHERE ci.black
UNION ALL
SELECT d.deck_id, d.user_id, 'R', 'Red'
FROM decks d
JOIN color_identities ci ON ci.color_identity_id = d.color_identity_id
WHERE ci.red
UNION ALL
SELECT d.deck_id, d.user_id, 'G', 'Green'
FROM decks d
JOIN color_identities ci ON ci.color_identity_id = d.color_identity_id
WHERE ci.green;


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

-- Expand saved lists on read so inventory follows edits and deletes without a backfill.
-- Existing API writes use PascalCase JSON; also accept camelCase imports.
-- Keep existing view columns in place. The combined label can exceed the primary commander's 120 characters.
CREATE VIEW mtg_private.collection_cards WITH (security_invoker = true) AS
SELECT d.user_id, d.deck_id, d.deck_name, d.commander, item.position,
       COALESCE(item.card->>'Name', item.card->>'name') AS card_name,
       COALESCE(item.card->>'Quantity', item.card->>'quantity')::integer AS quantity,
       COALESCE((SELECT string_agg(COALESCE(selected.card->>'name', selected.card->>'Name'), ' + ' ORDER BY selected.position)
                 FROM jsonb_array_elements(d.command_zone_cards) WITH ORDINALITY AS selected(card, position)), d.commander) AS command_zone_label
FROM public.decks d
JOIN public.decklists l USING (deck_id)
CROSS JOIN LATERAL jsonb_array_elements(l.cards) WITH ORDINALITY AS item(card, position);

REVOKE ALL ON mtg_private.collection_cards FROM PUBLIC, anon, authenticated;

COMMIT;
