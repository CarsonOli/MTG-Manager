BEGIN;

-- Preserve the existing primary commander while recording additional command-zone roles.
ALTER TABLE public.decks
    ADD COLUMN command_zone_cards JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN companion VARCHAR(120);

UPDATE public.decks
SET command_zone_cards = jsonb_build_array(jsonb_build_object('name', commander, 'role', 'commander'));

ALTER TABLE public.decks
    ADD CONSTRAINT decks_command_zone_cards_array_chk CHECK (jsonb_typeof(command_zone_cards) = 'array');

-- Keep existing view columns in place. The combined label can exceed the primary commander's 120 characters.
CREATE OR REPLACE VIEW mtg_private.collection_cards WITH (security_invoker = true) AS
SELECT d.user_id, d.deck_id, d.deck_name, d.commander, item.position,
       COALESCE(item.card->>'Name', item.card->>'name') AS card_name,
       COALESCE(item.card->>'Quantity', item.card->>'quantity')::integer AS quantity,
       COALESCE((SELECT string_agg(COALESCE(selected.card->>'name', selected.card->>'Name'), ' + ' ORDER BY selected.position)
                 FROM jsonb_array_elements(d.command_zone_cards) WITH ORDINALITY AS selected(card, position)), d.commander) AS command_zone_label
FROM public.decks d
JOIN public.decklists l USING (deck_id)
CROSS JOIN LATERAL jsonb_array_elements(l.cards) WITH ORDINALITY AS item(card, position);

COMMIT;
