-- Deck metadata and game results have their own update path. A missing row is an empty list.
CREATE TABLE decklists (
    deck_id BIGINT PRIMARY KEY REFERENCES decks(deck_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    cards JSONB NOT NULL CHECK (jsonb_typeof(cards) = 'array')
);
-- Private lists are accessed through the owner-scoped ASP.NET API.
ALTER TABLE decklists ENABLE ROW LEVEL SECURITY;
