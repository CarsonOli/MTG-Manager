import assert from 'node:assert/strict'
import test from 'node:test'
import { bodyTextRepeatsTitle, createTitleMatcher } from '../src/titleMatcher.ts'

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

test('a focused crop can include a noisy mana cost or a fused multiword title', () => {
  const read = createTitleMatcher(['Arcane Signet', 'Raging Goblin'])
  assert.equal(read('Arcane Signet x2OOz)', true).name, 'Arcane Signet')
  assert.equal(read('RagingGobIin', true).name, 'Raging Goblin')
  assert.equal(read('RagingGobIin'), null)
  assert.equal(read('Arcane Signet is a mana rock', true), null)
})

test('ambiguous fused titles still require a manual reading', () => {
  const read = createTitleMatcher(['Copper Tower', 'Copper Towel'])
  assert.equal(read('CopperTowex', true), null)
})

test('a repeated word in prose and a repeated physical title give different evidence', () => {
  assert.equal(bodyTextRepeatsTitle('The forest stirred around them.', 'Forest'), true)
  assert.equal(bodyTextRepeatsTitle('Forest', 'Forest'), false)
  assert.equal(bodyTextRepeatsTitle('X © 3', 'Forest'), false)
})
