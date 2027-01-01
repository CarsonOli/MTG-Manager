import type { DecklistCard } from './decklist'
import { cardNameKey, type CollectionMetadata } from './scryfall.ts'

export type CollectionDeck = { deckId: number; deckName: string; commander: string; cards: DecklistCard[] }
export type Grouping = 'all' | 'deck' | 'identity'
export type Ordering = 'name' | 'mana' | 'copies'
type Location = { deckId: number; deckName: string; quantity: number; commander: boolean }
export type OwnedCard = {
  name: string; metadata: CollectionMetadata | null; quantity: number; locations: Location[]
}
type Entry = { card: OwnedCard; quantity: number; commander: boolean }
type Group = { key: string; title: string; subtitle?: string; entries: Entry[]; quantity: number }
const colorNames: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' }
const compareName = new Intl.Collator('en', { sensitivity: 'base', numeric: true }).compare

// Saved quantities are the inventory. The deck commander only labels an existing copy.
export function buildInventory(decks: CollectionDeck[], metadata: Map<string, CollectionMetadata | null>) {
  const inventory = new Map<string, OwnedCard>()
  const resolve = (name: string) => metadata.get(cardNameKey(name))?.name ?? name.trim()
  for (const deck of decks) {
    const quantities = new Map<string, DecklistCard>()
    for (const card of deck.cards) {
      const key = cardNameKey(resolve(card.name))
      quantities.set(key, { name: card.name, quantity: (quantities.get(key)?.quantity ?? 0) + card.quantity })
    }
    const commanders = deck.commander.split(' + ').map(name => cardNameKey(resolve(name)))
    for (const [key, item] of quantities) {
      const card: OwnedCard = inventory.get(key) ?? {
        name: resolve(item.name), metadata: metadata.get(cardNameKey(item.name)) ?? null, quantity: 0, locations: [],
      }
      card.quantity += item.quantity
      card.locations.push({ deckId: deck.deckId, deckName: deck.deckName, quantity: item.quantity, commander: commanders.includes(key) })
      inventory.set(key, card)
    }
  }
  return [...inventory.values()]
}

export function groupInventory(cards: OwnedCard[], decks: CollectionDeck[], grouping: Grouping, ordering: Ordering) {
  const groups = new Map<string, Group>()
  function add(key: string, title: string, entry: Entry, subtitle?: string) {
    const group: Group = groups.get(key) ?? { key, title, subtitle, entries: [], quantity: 0 }
    group.entries.push(entry)
    group.quantity += entry.quantity
    groups.set(key, group)
  }
  const commanders = new Map(decks.map(d => [d.deckId, d.commander]))
  for (const card of cards) {
    if (grouping === 'all') {
      add('all', 'All cards', { card, quantity: card.quantity, commander: card.locations.some(loc => loc.commander) })
    } else if (grouping === 'deck') {
      for (const loc of card.locations) {
        add(String(loc.deckId), loc.deckName, { card, quantity: loc.quantity, commander: loc.commander }, commanders.get(loc.deckId))
      }
    } else {
      // A card that commands one deck and appears in another stays one entry with both locations.
      const commander = card.locations.some(loc => loc.commander)
      const code = card.metadata?.identity
      const title = commander ? 'Commanders' : !code ? 'Unknown color' : code === 'C' ? 'Colorless' :
        [...code].map(c => colorNames[c]).join(' / ')
      add(commander ? 'commanders' : code ?? 'unknown', title, { card, quantity: card.quantity, commander })
    }
  }
  for (const group of groups.values()) {
    group.entries.sort((a, b) => {
      if (ordering === 'copies' && a.quantity !== b.quantity) return b.quantity - a.quantity
      if (ordering === 'mana') {
        const valueA = a.card.metadata?.manaValue ?? Infinity
        const valueB = b.card.metadata?.manaValue ?? Infinity
        if (valueA !== valueB) return valueA - valueB
      }
      return compareName(a.card.name, b.card.name)
    })
  }
  const rank = (key: string) => {
    if (key === 'commanders') return -1
    if (key === 'unknown') return 100
    return key.length === 1 ? 'WUBRGC'.indexOf(key) : 10 + key.length
  }
  return [...groups.values()].sort((a, b) => (grouping === 'deck' ? 0 : rank(a.key) - rank(b.key)) || compareName(a.title, b.title))
}
