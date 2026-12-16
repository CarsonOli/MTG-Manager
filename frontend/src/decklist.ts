export type DecklistCard = { name: string; quantity: number }
export type Decklist = { revision: number; cards: DecklistCard[] }

// Preserve first-seen spelling and photo order while combining duplicate physical copies.
export function parseDecklist(text: string): DecklistCard[] {
  const cards = new Map<string, DecklistCard>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const match = /^(\d+)(?:x)?\s+(.+)$/i.exec(line)
    const name = (match?.[2] ?? line).trim()
    const quantity = (match ? Number(match[1]) : 1)
    const key = name.toLowerCase()
    const previous = cards.get(key)
    if (!Number.isInteger(quantity) || quantity < 1 || quantity + (previous?.quantity ?? 0) > 999 ||
        name.length > 250 || /^\d+x?$/i.test(name) || /[\t]/.test(name)) {
      throw new Error(`Check this decklist line: ${line}`)
    }
    if (previous) previous.quantity += quantity
    else cards.set(key, { name, quantity })
  }
  if (cards.size > 500) throw new Error('Use up to 500 distinct card names per decklist.')
  return [...cards.values()]
}

export function formatDecklist(cards: DecklistCard[]) {
  return cards.map(card => `${card.quantity} ${card.name}`).join('\n')
}
