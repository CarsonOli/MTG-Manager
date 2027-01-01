import assert from 'node:assert/strict'
import test from 'node:test'
import { buildInventory, groupInventory } from '../src/collection.ts'

const decks = [
  { deckId: 1, deckName: 'One', commander: 'Niv', cards: [
    { name: 'Niv', quantity: 1 }, { name: 'Sol Ring', quantity: 1 }, { name: 'Unknown title', quantity: 1 },
  ] },
  { deckId: 2, deckName: 'Two', commander: 'Unscanned commander', cards: [
    { name: 'sol ring', quantity: 2 }, { name: 'Niv', quantity: 1 }, { name: 'Izzet Charm', quantity: 1 },
    { name: 'Island', quantity: 4 },
  ] },
  { deckId: 3, deckName: 'No list', commander: 'Other commander', cards: [] },
]
const catalog = new Map([
  ['niv', { name: 'Niv', identity: 'UR', manaValue: 6 }],
  ['sol ring', { name: 'Sol Ring', identity: 'C', manaValue: 1 }],
  ['izzet charm', { name: 'Izzet Charm', identity: 'UR', manaValue: 2 }],
  ['island', { name: 'Island', identity: 'U', manaValue: 0 }],
])
const cards = buildInventory(decks, catalog)

test('counts only listed copies, preserving their deck and commander roles', () => {
  assert.equal(cards.length, 5)
  assert.equal(cards.reduce((sum, c) => sum + c.quantity, 0), 11)
  const ring = cards.find(c => c.name === 'Sol Ring')
  assert.deepEqual(ring.locations.map(l => [l.deckName, l.quantity]), [['One', 1], ['Two', 2]])
  const groups = groupInventory(cards, decks, 'identity', 'name')
  assert.deepEqual(groups.map(g => g.title), ['Commanders', 'Blue', 'Colorless', 'Blue / Red', 'Unknown color'])
  assert.equal(groups[0].entries[0].quantity, 2)
  assert.deepEqual(groups[0].entries[0].card.locations.map(l => l.commander), [true, false])
})

test('sorts within each deck, treating zero as a known mana value and missing metadata as unknown', () => {
  const groups = groupInventory(cards, decks, 'deck', 'mana')
  assert.deepEqual(groups[0].entries.map(e => e.card.name), ['Sol Ring', 'Niv', 'Unknown title'])
  assert.deepEqual(groups[1].entries.map(e => e.card.name), ['Island', 'Sol Ring', 'Izzet Charm', 'Niv'])
  assert.deepEqual(groups.map(g => g.quantity), [3, 8])
  assert.deepEqual(groupInventory(cards, decks, 'deck', 'name')[0].entries.map(e => e.card.name), ['Niv', 'Sol Ring', 'Unknown title'])
})

test('All cards combines copies across decks and sorts by copies, with names breaking ties', () => {
  const [all] = groupInventory(cards, decks, 'all', 'copies')
  assert.equal(all.quantity, 11)
  assert.deepEqual(all.entries.map(e => [e.card.name, e.quantity]), [
    ['Island', 4], ['Sol Ring', 3], ['Niv', 2], ['Izzet Charm', 1], ['Unknown title', 1],
  ])
  assert.equal(all.entries[1].card.locations.length, 2)
  const selected = buildInventory([decks[0]], catalog)
  assert.equal(groupInventory(selected, [decks[0]], 'all', 'name')[0].quantity, 3)
})
