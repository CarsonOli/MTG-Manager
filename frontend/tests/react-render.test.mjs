import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// A production bundle can compile with an incompatible renderer and still fail at startup.
test('the installed React and React DOM can render together', () => {
  assert.equal(renderToStaticMarkup(createElement('h1', null, 'Decks')), '<h1>Decks</h1>')
})
