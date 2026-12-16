import assert from 'node:assert/strict'
import test from 'node:test'
import { createTitleMatcher } from '../src/titleMatcher.ts'

const match = createTitleMatcher([
  "Honden of Night's Reach", 'Go-Shintai of Ancient Wars', 'Go-Shintai of Lost Wisdom',
  'Doomwake Giant', 'Island', 'Snow-Covered Island', 'The Wisp', 'The Wisps',
])

test('returns the canonical full name with punctuation, short noise, and mana symbols', () => {
  assert.equal(match('Honden of Night’s Reach 3@').name, "Honden of Night's Reach")
  assert.equal(match('[Snow-Covered Island]').name, 'Snow-Covered Island')
  assert.equal(match('Go=Shintai of Ancient Wars').name, 'Go-Shintai of Ancient Wars')
})
test('flags a distinctive near-match and rejects incomplete or ambiguous titles', () => {
  const near = match('Doomwake Glant')
  assert.equal(near.name, 'Doomwake Giant')
  assert.ok(near.score < 1)
  assert.equal(match('Go-Shintai of'), null)
  assert.equal(match('Return target Island to its owner'), null)
  assert.equal(match(''), null)
})
