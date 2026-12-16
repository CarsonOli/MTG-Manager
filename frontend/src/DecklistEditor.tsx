import { useEffect, useState } from 'react'
import { apiRequest } from './api'
import { formatDecklist, parseDecklist, type Decklist } from './decklist'
import { PhotoImport } from './PhotoImport'
import type { Deck } from './types'

// Metadata and game logging use the original deck endpoints. Card changes have a separate revision.
export function DecklistEditor({ deck, token, onClose }: { deck: Deck; token: string; onClose: () => void }) {
  const path = `/api/decks/${deck.deckId}/decklist`
  const [saved, setSaved] = useState<Decklist | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    apiRequest<Decklist>(path, token, { signal: controller.signal })
      .then(list => { if (!controller.signal.aborted) { setSaved(list); setText(formatDecklist(list.cards)) } })
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [path, token, attempt])

  let cards: Decklist['cards'] = []
  let invalid = ''
  try { cards = parseDecklist(text) } catch (err) { invalid = (err as Error).message }
  const dirty = saved && text !== formatDecklist(saved.cards)
  async function save() {
    if (!saved || invalid) return
    setSaving(true)
    setError('')
    setStatus('')
    try {
      const updated = await apiRequest<Decklist>(path, token, { method: 'PUT',
        body: JSON.stringify({ revision: saved.revision, cards }) })
      setSaved(updated)
      setText(formatDecklist(updated.cards))
      setStatus('Decklist saved.')
    } catch (err) { setError((err as Error).message) }
    finally { setSaving(false) }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(formatDecklist(cards)); setStatus('Decklist copied.') }
    catch { setError('Select the decklist text and copy it using your device menu.') }
  }

  return <section className="panel list-editor" aria-labelledby="decklist-heading">
    <div className="page-heading-row"><div><span className="eyebrow">Decklist</span>
      <h2 id="decklist-heading">{deck.deckName}</h2><p>{deck.commander}</p></div>
      <button className="button-secondary" onClick={() => {
        if (!dirty || window.confirm('Discard unsaved decklist changes?')) onClose()
      }}>Back to decks</button></div>
    {!saved && !error && <p role="status">Loading decklist…</p>}
    {error && <p className="error-text" role="alert">{error}</p>}
    {!saved && error && <button className="button-secondary" onClick={() => { setError(''); setAttempt(attempt + 1) }}>Retry</button>}
    {saved && <>
      <label className="list-input">Cards · {invalid ? 'check input' : cards.reduce((sum, card) => sum + card.quantity, 0)}
        <textarea rows={12} value={text} disabled={saving} spellCheck={false} placeholder={'1 Sol Ring\n8 Forest'}
          onChange={e => { setText(e.target.value); setStatus('') }} /></label>
      <p>Include the commander in your count. Enter one name per line, with an optional quantity.</p>
      {invalid && <p role="alert" className="error-text">{invalid}</p>}
      <div className="scan-actions">
        <button className="button-primary" disabled={saving || importing || !dirty || !!invalid} onClick={save}>
          {saving ? 'Saving…' : 'Save decklist'}</button>
        {!importing && <button className="button-secondary" disabled={saving} onClick={() => setImporting(true)}>Import photo</button>}
        <button className="button-text" disabled={!cards.length || !!invalid} onClick={copy}>Copy decklist</button>
      </div>
      {importing && <PhotoImport path={path} token={token} onCancel={() => setImporting(false)} onAdd={names => {
        setText(old => [old.trimEnd(), ...names.map(name => '1 ' + name)].filter(Boolean).join('\n'))
        setStatus(`Added ${names.length} cards to your draft. Save when ready.`)
        setImporting(false)
      }} />}
      {status && <p role="status">{status}</p>}
    </>}
  </section>
}
