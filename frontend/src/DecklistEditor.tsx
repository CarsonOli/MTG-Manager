import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { apiRequest } from './api'
import { formatDecklist, parseDecklist, type Decklist } from './decklist'
import { PhotoImport } from './PhotoImport'
import { cardNameKey } from './scryfall'
import type { Deck } from './types'

type EditorProps = {
  deck: Deck
  leaveGuardRef: RefObject<(() => boolean) | null>
  onClose: () => void
  onCollection: () => void
  onSaved: (count: number) => void
}

// Keep the server revision separate from the editable draft and the current photo batch.
export function DecklistEditor({ deck, leaveGuardRef, onClose, onCollection, onSaved }: EditorProps) {
  const path = `/api/decks/${deck.deckId}/decklist`
  const [saved, setSaved] = useState<Decklist | null>(null)
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [hasPhoto, setHasPhoto] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const textInput = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    apiRequest<Decklist>(path, { signal: controller.signal })
      .then(list => { if (!controller.signal.aborted) { setSaved(list); setText(formatDecklist(list.cards)) } })
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [path, attempt])

  let cards: Decklist['cards'] = []
  let invalid = ''
  try { cards = parseDecklist(text) } catch (err) { invalid = (err as Error).message }
  const total = cards.reduce((sum, card) => sum + card.quantity, 0)
  const dirty = !!saved && text !== formatDecklist(saved.cards)

  // All in-app exits share this check, including account sign-out and the global navigation.
  useLayoutEffect(() => {
    leaveGuardRef.current = () => !saving && (!(dirty || hasPhoto) ||
      window.confirm('Discard your unsaved decklist or photo review and leave?'))
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (leaveGuardRef.current && (dirty || hasPhoto || saving)) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      leaveGuardRef.current = null
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [dirty, hasPhoto, saving, leaveGuardRef])

  function finishImport() {
    setImporting(false)
    setHasPhoto(false)
    requestAnimationFrame(() => heading.current?.focus())
  }

  async function save() {
    if (!saved || invalid || saving) return
    setSaving(true)
    setError('')
    setStatus('')
    try {
      const updated = await apiRequest<Decklist>(path, { method: 'PUT',
        body: JSON.stringify({ revision: saved.revision, cards }) })
      const count = updated.cards.reduce((sum, item) => sum + item.quantity, 0)
      setSaved(updated)
      setText(formatDecklist(updated.cards))
      setEditing(false)
      setStatus(`Saved ${count} cards to ${deck.deckName}.`)
      onSaved(count)
      heading.current?.focus()
    } catch (err) { setError((err as Error).message) }
    finally { setSaving(false) }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(formatDecklist(cards)); setStatus('Decklist copied.') }
    catch { setEditing(true); setError('Select the decklist text and copy it using your device menu.') }
  }

  return <section className="panel list-editor" aria-labelledby="decklist-heading">
    <div className="page-heading-row"><div><span className="eyebrow">Decklist</span>
      <h2 id="decklist-heading" ref={heading} tabIndex={-1}>{deck.deckName}</h2>
      <p>{deck.commandZoneCards?.length
        ? deck.commandZoneCards.map(card => `${card.name}${card.role === 'background' ? ' (Background)' : ''}`).join(' + ')
        : deck.commander}</p>
      {deck.companion && <p>Companion · {deck.companion}</p>}</div>
      <button className="button-secondary" onClick={onClose} disabled={saving}>Back to decks</button></div>
    {!saved && !error && <p role="status">Loading decklist…</p>}
    {error && <p className="error-text" role="alert">{error}</p>}
    {!saved && error && <button className="button-secondary" onClick={() => { setError(''); setAttempt(attempt + 1) }}>Retry</button>}
    {saved && <>
      {!importing && <>
        <p className="decklist-summary">{invalid ? 'Check the text below' : `${total} cards · ${cards.length} distinct`}
          {dirty && <strong>Unsaved draft</strong>}</p>
        {status && <p role="status">{status}</p>}
        {!cards.length && !editing && <p>Add cards from a photo or paste a list. Partial decks are welcome.</p>}
        <div className="scan-actions">
          {dirty && <button className="button-primary" disabled={saving || !!invalid} onClick={save}>
            {saving ? 'Saving…' : 'Save decklist'}</button>}
          <button className={dirty ? 'button-secondary' : 'button-primary'} disabled={saving || !!invalid}
            onClick={() => { setImporting(true); setStatus('') }}>{dirty ? 'Scan another photo' : 'Scan photo'}</button>
          {!editing && <button className="button-secondary" disabled={saving} onClick={() => {
            setEditing(true)
            requestAnimationFrame(() => textInput.current?.focus())
          }}>{cards.length ? 'Edit as text' : 'Paste list'}</button>}
          {!!cards.length && <button className="button-text" disabled={!!invalid} onClick={copy}>Copy decklist</button>}
          {!!saved.cards.length && <button className="button-text" onClick={onCollection}>View in Collection</button>}
        </div>
        {editing ? <>
          <label className="list-input">Card names and quantities
            <textarea ref={textInput} rows={10} value={text} disabled={saving} spellCheck={false} placeholder={'1 Sol Ring\n8 Forest'}
              onChange={e => { setText(e.target.value); setStatus('') }} /></label>
          <p>Use one name per line, with an optional quantity. Include your commander if you own that copy.</p>
          {invalid && <p role="alert" className="error-text">{invalid}</p>}
          <button className="button-text" disabled={!!invalid || saving} onClick={() => setEditing(false)}>Preview list</button>
        </> : cards.length > 0 && <ul className="decklist-rows" aria-label="Decklist cards">
          {cards.map(card => <li key={card.name}><b>×{card.quantity}</b><span>{card.name}
            {deck.commandZoneCards?.some(selected => cardNameKey(selected.name) === cardNameKey(card.name))
              ? <small>Command zone</small> : null}</span></li>)}
        </ul>}
      </>}
      {importing && <PhotoImport path={path} onPhotoSelected={() => setHasPhoto(true)} onCancel={finishImport} onAdd={names => {
        setText(old => [old.trimEnd(), ...names.map(name => '1 ' + name)].filter(Boolean).join('\n'))
        setStatus(`Added ${names.length} cards to the draft. Save when ready.`)
        setEditing(false)
        finishImport()
      }} />}
    </>}
  </section>
}
