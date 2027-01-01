BEGIN;

-- Expand saved lists on read so inventory follows edits and deletes without a backfill.
-- Existing API writes use PascalCase JSON; also accept camelCase imports.
CREATE VIEW mtg_private.collection_cards WITH (security_invoker = true) AS
SELECT d.user_id, d.deck_id, d.deck_name, d.commander, item.position,
       COALESCE(item.card->>'Name', item.card->>'name') AS card_name,
       COALESCE(item.card->>'Quantity', item.card->>'quantity')::integer AS quantity
FROM public.decks d
JOIN public.decklists l USING (deck_id)
CROSS JOIN LATERAL jsonb_array_elements(l.cards) WITH ORDINALITY AS item(card, position);

REVOKE ALL ON mtg_private.collection_cards FROM PUBLIC, anon, authenticated;

COMMIT;
